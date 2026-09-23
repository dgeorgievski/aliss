export type Role =
  "clinic-user" | "dispatcher" | "radiologist" | "administrator";

export type Session =
  | { authenticated: false; antiforgeryToken: string }
  | {
      authenticated: true;
      role: Role;
      sessionEpoch: string;
      expiresInSeconds: number;
      antiforgeryToken: string;
      landingRoute: string;
    };

export type CaseItem = {
  caseId: string;
  state: "AwaitingAssignment" | "Assigned";
  version: number;
};
export type DemoStudy = { demoStudyId: string; label: string };
export type AssignmentTarget = { subjectId: string; displayLabel: string };
export type Page<T> = { items: T[]; nextCursor: string | null };

const knownCodes = new Set([
  "invalid-study-uid",
  "demo-study-not-found",
  "duplicate-case",
  "forbidden",
  "invalid-assignment-target",
  "precondition-required",
  "invalid-etag",
  "stale-etag",
  "invalid-transition",
  "case-not-found",
  "session-expired",
  "csrf-rejected",
  "invalid-cursor",
  "invalid-limit",
  "persistence-unavailable",
]);

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}

async function decode<T>(
  response: Response,
  guard: (value: unknown) => value is T,
): Promise<T> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new ApiError(response.status || 503, "service-error");
  }
  if (!response.ok) {
    const candidate =
      typeof value === "object" && value !== null && "code" in value
        ? String(value.code)
        : "service-error";
    throw new ApiError(
      response.status,
      knownCodes.has(candidate) ? candidate : "service-error",
    );
  }
  if (!guard(value)) throw new ApiError(503, "malformed-response");
  return value;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isCase = (value: unknown): value is CaseItem =>
  isObject(value) &&
  typeof value.caseId === "string" &&
  (value.state === "AwaitingAssignment" || value.state === "Assigned") &&
  Number.isInteger(value.version);
const isTarget = (value: unknown): value is AssignmentTarget =>
  isObject(value) &&
  typeof value.subjectId === "string" &&
  typeof value.displayLabel === "string" &&
  value.displayLabel.length <= 80;
const pageGuard =
  <T>(itemGuard: (value: unknown) => value is T) =>
  (value: unknown): value is Page<T> =>
    isObject(value) &&
    Array.isArray(value.items) &&
    value.items.every(itemGuard) &&
    (value.nextCursor === null || typeof value.nextCursor === "string");

export async function getSession(signal?: AbortSignal): Promise<Session> {
  const response = await fetch("/auth/session", {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  return decode(
    response,
    (value): value is Session =>
      isObject(value) &&
      typeof value.authenticated === "boolean" &&
      typeof value.antiforgeryToken === "string" &&
      (!value.authenticated ||
        (typeof value.role === "string" &&
          typeof value.sessionEpoch === "string" &&
          typeof value.landingRoute === "string" &&
          typeof value.expiresInSeconds === "number" &&
          Number.isFinite(value.expiresInSeconds) &&
          value.expiresInSeconds > 0 &&
          value.expiresInSeconds <= 86400)),
  );
}

export const sessionInvalidatedEvent = "aliss-session-invalidated";
function checkSession(response: Response) {
  if (response.status === 401)
    window.dispatchEvent(new Event(sessionInvalidatedEvent));
  return response;
}

async function request<T>(
  path: string,
  guard: (value: unknown) => value is T,
  signal?: AbortSignal,
): Promise<T> {
  return decode(
    checkSession(
      await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        signal,
      }),
    ),
    guard,
  );
}

const cursorQuery = (cursor?: string | null) =>
  cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
export const getAwaitingCases = (
  signal?: AbortSignal,
  cursor?: string | null,
) =>
  request(
    `/bff/cases?limit=25${cursorQuery(cursor)}`,
    pageGuard(isCase),
    signal,
  );
export const getTargets = (signal?: AbortSignal) =>
  request("/bff/assignment-targets?limit=25", pageGuard(isTarget), signal);
export const getAssignedCases = (
  signal?: AbortSignal,
  cursor?: string | null,
) =>
  request(
    `/bff/cases/assigned-to-me?limit=25${cursorQuery(cursor)}`,
    pageGuard(isCase),
    signal,
  );
export const getCase = (id: string, signal?: AbortSignal) =>
  request(`/bff/cases/${encodeURIComponent(id)}`, isCase, signal);

async function mutate<T>(
  path: string,
  method: "POST" | "PUT",
  body: unknown,
  antiforgeryToken: string,
  guard: (value: unknown) => value is T,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-TOKEN": antiforgeryToken,
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return decode(checkSession(response), guard);
}

export const getDemoStudies = (signal?: AbortSignal) =>
  request(
    "/bff/demo-studies",
    (value): value is { items: DemoStudy[] } =>
      isObject(value) &&
      Array.isArray(value.items) &&
      value.items.every(
        (item) =>
          isObject(item) &&
          typeof item.demoStudyId === "string" &&
          typeof item.label === "string" &&
          item.label.length <= 120,
      ),
    signal,
  );

export const createCase = (demoStudyId: string, token: string) =>
  mutate("/bff/cases", "POST", { demoStudyId }, token, isCase);

export async function assignCase(
  caseItem: CaseItem,
  subjectId: string,
  token: string,
): Promise<void> {
  const response = await fetch(
    `/bff/cases/${encodeURIComponent(caseItem.caseId)}/assignment`,
    {
      method: "PUT",
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": token,
        "If-Match": `"${caseItem.version}"`,
      },
      body: JSON.stringify({ radiologistSubjectId: subjectId }),
    },
  );
  checkSession(response);
  if (response.status === 204) return;
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new ApiError(response.status || 503, "service-error");
  }
  const candidate =
    isObject(value) && typeof value.code === "string"
      ? value.code
      : "service-error";
  throw new ApiError(
    response.status,
    knownCodes.has(candidate) ? candidate : "service-error",
  );
}

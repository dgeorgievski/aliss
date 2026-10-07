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
  "report-field-too-long",
  "report-fields-required",
  "report-final",
  "invalid-study-uid",
  "invalid-dicom",
  "unsupported-dicom",
  "upload-limits",
  "mixed-study",
  "mixed-studies",
  "inconsistent-metadata",
  "duplicate-instance",
  "upload-interrupted",
  "upload-unavailable",
  "duplicate-study",
  "upload-conflict",
  "upload-busy",
  "upload-failed",
  "upload-not-found",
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
  signal?: AbortSignal,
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
    signal,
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

export const createCase = (
  demoStudyId: string,
  token: string,
  signal?: AbortSignal,
) => mutate("/bff/cases", "POST", { demoStudyId }, token, isCase, {}, signal);

export async function assignCase(
  caseItem: CaseItem,
  subjectId: string,
  token: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `/bff/cases/${encodeURIComponent(caseItem.caseId)}/assignment`,
    {
      method: "PUT",
      signal,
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

export type Upload = {
  uploadId: string;
  status: "receiving" | "processing" | "ready" | "failed";
  demoStudyId?: string | null;
};
const isUpload = (value: unknown): value is Upload =>
  isObject(value) &&
  typeof value.uploadId === "string" &&
  ["receiving", "processing", "ready", "failed"].includes(
    String(value.status),
  ) &&
  (value.demoStudyId == null || typeof value.demoStudyId === "string") &&
  (value.status !== "ready" || typeof value.demoStudyId === "string");

export const beginUpload = (token: string, signal?: AbortSignal) =>
  mutate("/bff/uploads", "POST", {}, token, isUpload, {}, signal);
export const getUpload = (id: string, signal?: AbortSignal) =>
  request(`/bff/uploads/${encodeURIComponent(id)}`, isUpload, signal);

export function uploadFiles(
  id: string,
  files: File[],
  token: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
  onProcessing: () => void,
): Promise<Upload> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => signal.removeEventListener("abort", abort);
    xhr.open("POST", `/bff/uploads/${encodeURIComponent(id)}/files`);
    xhr.setRequestHeader("X-CSRF-TOKEN", token);
    xhr.timeout = 180000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.upload.onload = () => {
      onProgress(100);
      onProcessing();
    };
    xhr.onload = () => {
      cleanup();
      // Reuse the safe allowlisted error decoder. Never display raw response text.
      const response = new Response(xhr.responseText, { status: xhr.status });
      void decode(checkSession(response), isUpload).then(resolve, reject);
    };
    xhr.onerror = xhr.ontimeout = () => {
      cleanup();
      reject(new ApiError(503, "upload-interrupted"));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    const body = new FormData();
    // Do not transmit identifying filenames; validation relies on DICOM content.
    files.forEach((file) => body.append("files", file, "instance.dcm"));
    xhr.send(body);
  });
}

export type Report = {
  caseId: string;
  state: "Draft" | "Final";
  revision: number;
  findings: string;
  impression: string;
  authorSubjectId: string | null;
  finalizedAt: string | null;
  versionNumber: number | null;
  currentVersion: number | null;
  predecessorVersion: number | null;
  amendmentReason: string | null;
  contentSha256: string | null;
  hashFormat: string | null;
};
export type ClinicCase = CaseItem & { reportAvailable: boolean };
const nullableVersion = (value: unknown) =>
  value === null || (Number.isSafeInteger(value) && Number(value) > 0);
const isVersionMetadata = (value: unknown): value is ReportVersion =>
  isObject(value) &&
  Number.isSafeInteger(value.versionNumber) &&
  Number(value.versionNumber) > 0 &&
  Number.isSafeInteger(value.revision) &&
  Number(value.revision) > 0 &&
  typeof value.authorSubjectId === "string" &&
  typeof value.finalizedAt === "string" &&
  nullableVersion(value.predecessorVersion) &&
  (value.amendmentReason === null ||
    (typeof value.amendmentReason === "string" &&
      value.amendmentReason.length <= 10000)) &&
  typeof value.contentSha256 === "string" &&
  /^[a-f0-9]{64}$/.test(value.contentSha256) &&
  value.hashFormat === "aliss-report-content-v1";
export type ReportVersion = Pick<
  Report,
  | "versionNumber"
  | "revision"
  | "authorSubjectId"
  | "finalizedAt"
  | "predecessorVersion"
  | "amendmentReason"
  | "contentSha256"
  | "hashFormat"
>;
export type ReportHistory = {
  items: ReportVersion[];
  nextBefore: number | null;
  currentVersion: number | null;
};
const isReport = (value: unknown): value is Report =>
  isObject(value) &&
  typeof value.caseId === "string" &&
  (value.state === "Draft" || value.state === "Final") &&
  Number.isInteger(value.revision) &&
  Number(value.revision) >= 0 &&
  typeof value.findings === "string" &&
  value.findings.length <= 10000 &&
  typeof value.impression === "string" &&
  value.impression.length <= 10000 &&
  (value.authorSubjectId === null ||
    typeof value.authorSubjectId === "string") &&
  (value.finalizedAt === null || typeof value.finalizedAt === "string") &&
  nullableVersion(value.versionNumber) &&
  nullableVersion(value.currentVersion) &&
  nullableVersion(value.predecessorVersion) &&
  (value.amendmentReason === null ||
    (typeof value.amendmentReason === "string" &&
      value.amendmentReason.length <= 10000)) &&
  (value.state === "Final"
    ? isVersionMetadata(value)
    : value.versionNumber === null &&
      value.contentSha256 === null &&
      value.hashFormat === null);
export const getReportDraft = (id: string, signal?: AbortSignal) =>
  request(
    `/bff/cases/${encodeURIComponent(id)}/report/draft`,
    isReport,
    signal,
  );
export const getReportVersion = (
  id: string,
  version: number,
  signal?: AbortSignal,
) =>
  request(
    `/bff/cases/${encodeURIComponent(id)}/report/versions/${version}`,
    isReport,
    signal,
  );
export const getReportHistory = (
  id: string,
  before?: number,
  signal?: AbortSignal,
) =>
  request(
    `/bff/cases/${encodeURIComponent(id)}/report/versions${before ? `?before=${before}` : ""}`,
    (value): value is ReportHistory =>
      isObject(value) &&
      Array.isArray(value.items) &&
      value.items.length <= 50 &&
      value.items.every(isVersionMetadata) &&
      nullableVersion(value.nextBefore) &&
      nullableVersion(value.currentVersion),
    signal,
  );
export const beginReportAmendment = (
  id: string,
  revision: number,
  reason: string,
  token: string,
  signal?: AbortSignal,
) =>
  mutate(
    `/bff/cases/${encodeURIComponent(id)}/report/amendments`,
    "POST",
    { reason },
    token,
    isReport,
    { "If-Match": `"${revision}"` },
    signal,
  );
export const getReport = (id: string, signal?: AbortSignal) =>
  request(`/bff/cases/${encodeURIComponent(id)}/report`, isReport, signal);
export const saveReport = (
  id: string,
  revision: number,
  findings: string,
  impression: string,
  token: string,
  signal?: AbortSignal,
) =>
  mutate(
    `/bff/cases/${encodeURIComponent(id)}/report`,
    "PUT",
    { findings, impression },
    token,
    isReport,
    { "If-Match": `"${revision}"` },
    signal,
  );
export const finalizeReport = (
  id: string,
  revision: number,
  token: string,
  signal?: AbortSignal,
) =>
  mutate(
    `/bff/cases/${encodeURIComponent(id)}/report/finalize`,
    "POST",
    {},
    token,
    isReport,
    { "If-Match": `"${revision}"` },
    signal,
  );
export const getClinicCases = (signal?: AbortSignal, cursor?: string | null) =>
  request(
    `/bff/cases/mine?limit=25${cursorQuery(cursor)}`,
    pageGuard(
      (value): value is ClinicCase =>
        isObject(value) &&
        typeof value.reportAvailable === "boolean" &&
        isCase(value),
    ),
    signal,
  );

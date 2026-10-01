import { afterEach, expect, test, vi } from "vitest";
import {
  ApiError,
  assignCase,
  getAssignedCases,
  getSession,
  getReport,
  getReportHistory,
} from "./client";

afterEach(() => vi.unstubAllGlobals());

test("rejects malformed authenticated session without rendering server data", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            authenticated: true,
            role: "<script>",
            antiforgeryToken: "token",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    ),
  );
  await expect(getSession()).rejects.toMatchObject({
    code: "malformed-response",
  });
});

test("maps only allowlisted problem codes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ code: "internal-sql-detail" }), {
          status: 503,
          headers: { "Content-Type": "application/problem+json" },
        }),
    ),
  );
  await expect(getAssignedCases()).rejects.toEqual(
    new ApiError(503, "service-error"),
  );
});

test("assignment sends the exact list version and does not retry", async () => {
  const request = vi.fn(
    async () =>
      new Response(JSON.stringify({ code: "stale-etag" }), {
        status: 412,
        headers: { "Content-Type": "application/problem+json" },
      }),
  );
  vi.stubGlobal("fetch", request);
  await expect(
    assignCase(
      { caseId: "opaque-case", state: "AwaitingAssignment", version: 7 },
      "opaque-target",
      "csrf-token",
    ),
  ).rejects.toMatchObject({ status: 412, code: "stale-etag" });
  expect(request).toHaveBeenCalledTimes(1);
  const calls = request.mock.calls as unknown as Array<[string, RequestInit]>;
  expect(calls[0]?.[1]).toMatchObject({
    headers: expect.objectContaining({
      "If-Match": '"7"',
      "X-CSRF-TOKEN": "csrf-token",
    }),
  });
});

test.each([undefined, 0, -1, "300", null, 86401])(
  "rejects invalid fixed expiry %s",
  async (expiresInSeconds) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              authenticated: true,
              role: "radiologist",
              sessionEpoch: "epoch",
              landingRoute: "/assigned",
              antiforgeryToken: "token",
              expiresInSeconds,
            }),
          ),
      ),
    );
    await expect(getSession()).rejects.toMatchObject({
      code: "malformed-response",
    });
  },
);

test("upload uses CSRF, safe filenames, actual byte progress and abort cleanup", async () => {
  const { uploadFiles } = await import("./client");
  const holder: { xhr?: any } = {};
  class FakeXhr {
    upload: any = {};
    open = vi.fn();
    setRequestHeader = vi.fn();
    send = vi.fn();
    abort = vi.fn(() => this.onabort());
    onabort = () => {};
    constructor() {
      Object.assign(holder, { xhr: this });
    }
  }
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  const controller = new AbortController();
  const progress = vi.fn();
  const processing = vi.fn();
  const pending = uploadFiles(
    "opaque-id",
    [new File(["synthetic"], "private-name.dcm")],
    "csrf-token",
    controller.signal,
    progress,
    processing,
  );
  const xhr = holder.xhr;
  expect(xhr.open).toHaveBeenCalledWith("POST", "/bff/uploads/opaque-id/files");
  expect(xhr.setRequestHeader).toHaveBeenCalledWith(
    "X-CSRF-TOKEN",
    "csrf-token",
  );
  expect(xhr.send.mock.calls[0][0].get("files").name).toBe("instance.dcm");
  xhr.upload.onprogress({ lengthComputable: true, loaded: 3, total: 4 });
  expect(progress).toHaveBeenCalledWith(75);
  xhr.upload.onload();
  expect(processing).toHaveBeenCalledOnce();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(xhr.abort).toHaveBeenCalledOnce();
});

const finalizedReport = {
  caseId: "fictional-case",
  state: "Final",
  revision: 1,
  findings: "Fictional findings",
  impression: "Fictional impression",
  authorSubjectId: "fictional-author",
  finalizedAt: "2026-10-01T12:00:00Z",
  versionNumber: 1,
  currentVersion: 1,
  predecessorVersion: null,
  amendmentReason: null,
  contentSha256: "a".repeat(64),
  hashFormat: "aliss-report-content-v1",
};
test.each([
  { contentSha256: "invalid" },
  { hashFormat: "unknown-format" },
  { versionNumber: Number.MAX_SAFE_INTEGER + 1 },
  { amendmentReason: "x".repeat(10001) },
])("rejects malformed protected final metadata %j", async (override) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ ...finalizedReport, ...override })),
    ),
  );
  await expect(getReport("fictional-case")).rejects.toMatchObject({
    code: "malformed-response",
  });
});
test("rejects oversized history pages instead of retaining unbounded protected metadata", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: Array(51).fill(finalizedReport),
            nextBefore: null,
            currentVersion: 1,
          }),
        ),
    ),
  );
  await expect(getReportHistory("fictional-case")).rejects.toMatchObject({
    code: "malformed-response",
  });
});

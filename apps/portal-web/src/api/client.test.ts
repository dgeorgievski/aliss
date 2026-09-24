import { afterEach, expect, test, vi } from "vitest";
import { ApiError, assignCase, getAssignedCases, getSession } from "./client";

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

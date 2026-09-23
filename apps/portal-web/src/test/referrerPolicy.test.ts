import { describe, expect, it } from "vitest";
import { referrerPolicyForRequest } from "../../vite.config";

describe("Vite response-specific referrer policy", () => {
  it.each([
    "/",
    "/create",
    "/dispatch",
    "/assigned",
    "/cases/opaque-case-id",
    "/no-workflow",
    "/signed-out",
    "/error",
    "/unknown-spa-route",
  ])("uses same-origin for navigable portal HTML %s", (path) => {
    expect(referrerPolicyForRequest("GET", path, "text/html")).toBe(
      "same-origin",
    );
  });

  it.each([
    "/auth/session",
    "/auth/login",
    "/auth/logout",
    "/bff/cases",
    "/api/cases",
    "/signin-oidc",
    "/signout-callback-oidc",
    "/health/ready",
    "/assets/app.js",
    "/src/main.tsx",
    "/@vite/client",
  ])("keeps strict routes no-referrer %s", (path) => {
    expect(referrerPolicyForRequest("GET", path, "text/html")).toBe(
      "no-referrer",
    );
  });

  it.each([400, 403, 404, 405, 500, 502])(
    "keeps generated errors strict (%s)",
    (status) => {
      expect(referrerPolicyForRequest("GET", "/", "text/html", status)).toBe(
        "no-referrer",
      );
    },
  );

  it.each([
    "application/javascript",
    "text/css",
    "image/svg+xml",
    "text/htmlish",
  ])("keeps assets and non-HTML representations strict (%s)", (contentType) => {
    expect(referrerPolicyForRequest("GET", "/logo", contentType)).toBe(
      "no-referrer",
    );
  });

  it("recognizes HTML with charset", () => {
    expect(
      referrerPolicyForRequest("HEAD", "/error", "text/html; charset=utf-8"),
    ).toBe("same-origin");
  });

  it("keeps non-document and unsafe requests no-referrer", () => {
    expect(referrerPolicyForRequest("GET", "/", "application/json")).toBe(
      "no-referrer",
    );
    expect(referrerPolicyForRequest("POST", "/", "text/html")).toBe(
      "no-referrer",
    );
  });
});

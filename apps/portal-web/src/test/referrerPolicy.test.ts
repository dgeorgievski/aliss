import { describe, expect, it } from "vitest";
import {
  isCanonicalDevelopmentRequest,
  referrerPolicyForRequest,
} from "../../vite.config";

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

describe("Vite canonical request boundary", () => {
  it("accepts only exact raw authority and origin-form request targets", () => {
    expect(
      isCanonicalDevelopmentRequest("127.0.0.1:5173", "/auth/session"),
    ).toBe(true);
    for (const host of [
      "localhost:5173",
      "127.0.0.1",
      "127.0.0.1:8080",
      "attacker.invalid",
      "127.0.0.1:5173,localhost:5173",
    ])
      expect(isCanonicalDevelopmentRequest(host, "/auth/session")).toBe(false);
    for (const target of [
      "http://localhost:8080/realms/aliss",
      "//localhost:8080/",
      "",
    ])
      expect(isCanonicalDevelopmentRequest("127.0.0.1:5173", target)).toBe(
        false,
      );
  });
});

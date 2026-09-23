import { expect, request, test } from "@playwright/test";
import {
  assertCookieBoundaries,
  login,
  observeCookieTraffic,
  portalOrigin,
} from "./auth-helpers";

test("interactive login establishes normalized cookie session", async ({
  page,
  context,
}) => {
  let portalPageErrors = 0;
  page.on("pageerror", () => {
    if (new URL(page.url()).origin === portalOrigin) portalPageErrors++;
  });
  await page.addInitScript(() => {
    (
      window as unknown as { scriptPolicyViolation: boolean }
    ).scriptPolicyViolation = false;
    window.addEventListener("securitypolicyviolation", (event) => {
      if (event.effectiveDirective.startsWith("script-src"))
        (
          window as unknown as { scriptPolicyViolation: boolean }
        ).scriptPolicyViolation = true;
    });
  });
  const jar = await request.newContext();
  try {
    for (const action of ["login", "logout"]) {
      const bootstrap = await jar.get(`${portalOrigin}/auth/session`);
      const response = await jar.post(`${portalOrigin}/auth/${action}`, {
        headers: { Origin: portalOrigin },
        form: {
          __RequestVerificationToken: (await bootstrap.json()).antiforgeryToken,
          returnUrl: "/",
        },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(302);
      expect(response.headers()["referrer-policy"]).toBe("no-referrer");
      const state = new URL(response.headers().location).searchParams.get(
        "state",
      );
      expect(typeof state === "string").toBe(true);
      const callback = new URL(
        `${portalOrigin}/${action === "login" ? "signin-oidc" : "signout-callback-oidc"}`,
      );
      callback.searchParams.set("state", state!);
      if (action === "login")
        callback.searchParams.set("code", "invalid-synthetic-code");
      const completion = await jar.get(callback.toString(), {
        maxRedirects: 0,
      });
      expect(completion.headers()["referrer-policy"]).toBe("no-referrer");
      expect(completion.headers()["cache-control"]).toContain("no-store");
    }
  } finally {
    await jar.dispose();
  }
  const traffic = observeCookieTraffic(page);
  await login(page, "clinic-user-a", "/create");
  await expect(
    page.getByRole("heading", { name: "Create a synthetic case" }),
  ).toBeVisible();
  const session = await page.evaluate(async () => {
    const response = await fetch("/auth/session", { cache: "no-store" });
    const body = await response.json();
    return {
      status: response.status,
      authenticated: body.authenticated === true,
      role: body.role,
    };
  });
  expect(session.status).toBe(200);
  expect(session.authenticated).toBe(true);
  expect(session.role).toBe("clinic-user");
  await assertCookieBoundaries(context, traffic);
  expect(portalPageErrors).toBe(0);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { scriptPolicyViolation: boolean })
          .scriptPolicyViolation,
    ),
  ).toBe(false);
});

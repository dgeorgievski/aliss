import { hook } from "./lifecycle-hook";
import { expect, test } from "@playwright/test";
import { login, portalOrigin } from "./auth-helpers";

// Execute separately with one worker: these hooks intentionally change the
// local synthetic stack and must never overlap fixed-expiry or other suites.

test("API restart invalidates the server-side ticket", async ({ page }) => {
  test.setTimeout(150_000); // Includes the explicitly coordinated service restart.
  console.log("infra phase: login-start");
  await login(page, "clinic-user-a", "/create");
  console.log("infra phase: login-complete");
  await page.getByLabel("Synthetic Study UID").fill("2.25.13.901");
  hook("restart-api");
  const denied = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/bff/cases" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  expect((await denied).status()).toBe(401);
  await expect(
    page.getByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
});

test("unavailable IdP logout revokes locally and next login requires interaction", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000); // Includes stopping and restoring the IdP.
  console.log("infra phase: login-start");
  await login(page, "clinic-user-a", "/create");
  console.log("infra phase: login-complete");
  const survivingIdpSession = (
    await context.cookies("http://localhost:8080/realms/aliss/")
  ).some((cookie) => cookie.name === "KEYCLOAK_SESSION");
  expect(survivingIdpSession).toBe(true);
  hook("stop-idp");
  try {
    console.log("infra phase: bootstrap-start");
    const bootstrap = await context.request.get(`${portalOrigin}/auth/session`);
    console.log("infra phase: logout-post-start");
    const response = await context.request.post(`${portalOrigin}/auth/logout`, {
      headers: { Origin: portalOrigin },
      form: {
        __RequestVerificationToken: (await bootstrap.json()).antiforgeryToken,
      },
      maxRedirects: 0,
    });
    console.log("infra phase: logout-post-complete");
    expect(response.status()).toBe(302);
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    console.log("infra phase: unavailable-upstream-start");
    const upstream = await context.request.get(response.headers().location, {
      maxRedirects: 0,
      timeout: 10_000,
    });
    console.log("infra phase: unavailable-upstream-complete");
    expect([502, 503, 504].includes(upstream.status())).toBe(true);
    console.log("infra phase: local-revocation-start");
    const session = await context.request.get(`${portalOrigin}/auth/session`);
    expect((await session.json()).authenticated === false).toBe(true);
    console.log("infra phase: local-revocation-complete");
  } finally {
    hook("start-idp");
  }
  // login() explicitly requires the interactive username/password screen even
  // though the IdP cookie survived its failed upstream signout.
  console.log("infra phase: interactive-relogin-start");
  await login(page, "administrator-a", "/no-workflow");
  console.log("infra phase: interactive-relogin-complete");
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
});

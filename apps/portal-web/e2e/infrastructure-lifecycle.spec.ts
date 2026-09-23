import { hook } from "./lifecycle-hook";
import { expect, test } from "@playwright/test";
import { login, portalOrigin } from "./auth-helpers";

// Execute separately with one worker: these hooks intentionally change the
// local synthetic stack and must never overlap fixed-expiry or other suites.

test("API restart invalidates the server-side ticket", async ({ page }) => {
  test.setTimeout(150_000); // Includes the explicitly coordinated service restart.
  await login(page, "clinic-user-a", "/create");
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
  await login(page, "clinic-user-a", "/create");
  const survivingIdpSession = (
    await context.cookies("http://localhost:8080/realms/aliss/")
  ).some((cookie) => cookie.name === "KEYCLOAK_SESSION");
  expect(survivingIdpSession).toBe(true);
  hook("stop-idp");
  try {
    const bootstrap = await context.request.get(`${portalOrigin}/auth/session`);
    const response = await context.request.post(`${portalOrigin}/auth/logout`, {
      headers: { Origin: portalOrigin },
      form: {
        __RequestVerificationToken: (await bootstrap.json()).antiforgeryToken,
      },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    const upstream = await context.request.get(response.headers().location, {
      maxRedirects: 0,
      timeout: 10_000,
    });
    expect([502, 503, 504].includes(upstream.status())).toBe(true);
    const session = await context.request.get(`${portalOrigin}/auth/session`);
    expect((await session.json()).authenticated === false).toBe(true);
  } finally {
    hook("start-idp");
  }
  // login() explicitly requires the interactive username/password screen even
  // though the IdP cookie survived its failed upstream signout.
  await login(page, "administrator-a", "/no-workflow");
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
});

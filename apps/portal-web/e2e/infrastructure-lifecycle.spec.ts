import { hook } from "./lifecycle-hook";
import { expect, test } from "@playwright/test";
import {
  installWorkflowCatalog,
  selectWorkflowStudy,
  login,
  portalOrigin,
} from "./auth-helpers";

// Execute separately with one worker: these hooks intentionally change the
// local synthetic stack and must never overlap fixed-expiry or other suites.

test("API restart invalidates server ticket and pending genuine callback", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000); // Includes the explicitly coordinated service restart.
  console.log("infra phase: login-start");
  await installWorkflowCatalog(page);
  await login(page, "clinic-user-a", "/create");
  console.log("infra phase: login-complete");
  await selectWorkflowStudy(page);
  const pending = await browser.newContext();
  try {
    const password = process.env.ALISS_DEMO_PASSWORD;
    if (!password)
      throw new Error("Local synthetic identity password is required");
    const pendingPage = await pending.newPage();
    const bootstrap = await pending.request.get(`${portalOrigin}/auth/session`);
    const challenge = await pending.request.post(`${portalOrigin}/auth/login`, {
      headers: { Origin: portalOrigin },
      form: {
        __RequestVerificationToken: (await bootstrap.json()).antiforgeryToken,
        returnUrl: "/",
      },
      maxRedirects: 0,
    });
    expect(challenge.status()).toBe(302);
    let callback = "";
    await pendingPage.route(
      "**/login-actions/authenticate**",
      async (route) => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        const response = await route.fetch({ maxRedirects: 0 });
        if (response.status() === 302)
          callback = response.headers().location ?? "";
        await route.fulfill({
          status: 200,
          contentType: "text/plain",
          body: "Synthetic pending callback captured",
        });
      },
    );
    await pendingPage.goto(challenge.headers().location);
    await pendingPage.locator("#username").fill("clinic-user-a");
    await pendingPage.locator("#password").fill(password);
    await pendingPage.locator("#kc-login").click();
    expect(callback.length > 0).toBe(true);
    const target = new URL(callback);
    expect(
      target.origin === portalOrigin &&
        target.pathname === "/signin-oidc" &&
        target.searchParams.has("code") &&
        target.searchParams.has("state"),
    ).toBe(true);
    hook("restart-api");
    const rejected = await pending.request.get(callback, { maxRedirects: 0 });
    expect(rejected.status()).toBe(302);
    expect(
      new URL(rejected.headers().location, portalOrigin).pathname === "/error",
    ).toBe(true);
    const session = await pending.request.get(`${portalOrigin}/auth/session`);
    expect((await session.json()).authenticated === false).toBe(true);
  } finally {
    await pending.close();
  }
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
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
});

test("unavailable IdP logout revokes locally and next login requires interaction", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000); // Includes stopping and restoring the IdP.
  console.log("infra phase: login-start");
  await installWorkflowCatalog(page);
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
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
});

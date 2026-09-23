import { expect, test } from "@playwright/test";
import { login, portalOrigin } from "./auth-helpers";

test("valid antiforgery token cannot bypass exact Origin", async ({
  page,
  context,
}) => {
  await login(page, "clinic-user-a", "/create");
  const session = await context.request.get(`${portalOrigin}/auth/session`);
  const token = (await session.json()).antiforgeryToken;
  const inactiveOrigin = portalOrigin.endsWith(":8080")
    ? "http://127.0.0.1:5173"
    : "http://127.0.0.1:8080";
  for (const origin of [
    undefined,
    "null",
    "http://localhost:8080",
    "https://foreign.invalid",
    inactiveOrigin,
  ]) {
    const response = await context.request.post(`${portalOrigin}/bff/cases`, {
      headers: { "X-CSRF-TOKEN": token, ...(origin ? { Origin: origin } : {}) },
      data: { studyUid: "2.25.13.902" },
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).code === "csrf-rejected").toBe(true);
  }
  const missingToken = await context.request.post(`${portalOrigin}/bff/cases`, {
    headers: { Origin: portalOrigin },
    data: { studyUid: "2.25.13.902" },
  });
  expect(missingToken.status()).toBe(403);
});

test("consumed login callback cannot create another session", async ({
  page,
  context,
}) => {
  let callback = "";
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/signin-oidc")
      callback = request.url();
  });
  await login(page, "clinic-user-a", "/create");
  expect(callback.length > 0).toBe(true);
  await context.clearCookies({ name: "aliss.portal.session" });
  // Keep captured callback only in process memory; reporter never emits errors.
  const replay = await context.request.get(callback, { maxRedirects: 0 });
  expect(replay.status()).toBe(302);
  expect(
    new URL(replay.headers().location, portalOrigin).pathname === "/error",
  ).toBe(true);
  const session = await context.request.get(`${portalOrigin}/auth/session`);
  expect((await session.json()).authenticated === false).toBe(true);
});

for (const control of ["correlation", "nonce", "code", "pkce"] as const) {
  test(`callback fails closed when ${control} validation fails`, async ({
    page,
    context,
  }) => {
    const password = process.env.ALISS_DEMO_PASSWORD;
    if (!password)
      throw new Error("Local synthetic identity password is required");
    const bootstrap = await context.request.get(`${portalOrigin}/auth/session`);
    const challenge = await context.request.post(`${portalOrigin}/auth/login`, {
      headers: { Origin: portalOrigin },
      form: {
        __RequestVerificationToken: (await bootstrap.json()).antiforgeryToken,
        returnUrl: "/",
      },
      maxRedirects: 0,
    });
    expect(challenge.status()).toBe(302);
    const authorization = new URL(challenge.headers().location);
    expect(
      authorization.searchParams.get("code_challenge_method") === "S256",
    ).toBe(true);
    if (control === "pkce")
      authorization.searchParams.set("code_challenge", "A".repeat(43));
    let callback = "";
    // Capture the IdP's genuine redirect without following it. Routing a
    // redirected request itself is not supported consistently across engines.
    // The actual callback is then submitted with the browser's cookie jar via
    // Playwright HTTP so precisely one protocol control can be invalidated.
    await page.route("**/login-actions/authenticate**", async (route) => {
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
        body: "Synthetic callback captured",
      });
    });
    await page.goto(authorization.toString());
    await page.locator("#username").fill("clinic-user-a");
    await page.locator("#password").fill(password);
    await page.locator("#kc-login").click();
    expect(callback.length > 0).toBe(true);
    const target = new URL(callback);
    expect(
      target.origin === portalOrigin && target.pathname === "/signin-oidc",
    ).toBe(true);
    if (control === "code")
      target.searchParams.set("code", "invalid-synthetic-code");
    if (control === "correlation" || control === "nonce")
      await context.clearCookies({
        name:
          control === "nonce"
            ? /^aliss\.oidc\.nonce\./
            : /^aliss\.oidc\.corr\./,
      });
    const response = await context.request.get(target.toString(), {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    expect(
      new URL(response.headers().location, portalOrigin).pathname === "/error",
    ).toBe(true);
    const session = await context.request.get(`${portalOrigin}/auth/session`);
    expect((await session.json()).authenticated === false).toBe(true);
    expect(
      (await context.cookies()).some(
        (cookie) => cookie.name === "aliss.portal.session",
      ),
    ).toBe(false);
  });
}

test("logout callback rejects missing unknown and login-kind state", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const session = await context.request.get(`${portalOrigin}/auth/session`);
  const challenge = await context.request.post(`${portalOrigin}/auth/login`, {
    headers: { Origin: portalOrigin },
    form: {
      __RequestVerificationToken: (await session.json()).antiforgeryToken,
      returnUrl: "/",
    },
    maxRedirects: 0,
  });
  expect(challenge.status()).toBe(302);
  const loginState = new URL(challenge.headers().location).searchParams.get(
    "state",
  )!;
  for (const state of [undefined, "A".repeat(43), loginState]) {
    const url = new URL(`${portalOrigin}/signout-callback-oidc`);
    if (state) url.searchParams.set("state", state);
    const response = await context.request.get(url.toString(), {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    expect(
      new URL(response.headers().location, portalOrigin).pathname === "/error",
    ).toBe(true);
  }
  const anonymous = await context.request.get(`${portalOrigin}/auth/session`);
  expect((await anonymous.json()).authenticated === false).toBe(true);
});

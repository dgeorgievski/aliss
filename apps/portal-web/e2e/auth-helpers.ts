import {
  expect,
  type BrowserContext,
  type Page,
  type Request,
} from "@playwright/test";

export const portalOrigin = "http://127.0.0.1:8080";
export const identityOrigin = "http://localhost:8080";

export type CookieTraffic = {
  identity: string[];
  portal: string[];
  callbacks: string[];
  privacyChecks: Promise<boolean>[];
};

export function observeCookieTraffic(page: Page): CookieTraffic {
  const traffic: CookieTraffic = {
    identity: [],
    portal: [],
    callbacks: [],
    privacyChecks: [],
  };
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    traffic.privacyChecks.push(
      request.allHeaders().then((headers) => {
        const cookie = headers["cookie"] ?? "";
        const referer = headers["referer"] ?? "";
        if (url.hostname === "localhost") traffic.identity.push(cookie);
        if (url.hostname === "127.0.0.1") traffic.portal.push(cookie);
        if (url.hostname === "127.0.0.1" && url.pathname === "/signin-oidc")
          traffic.callbacks.push(cookie);
        return (
          !(url.hostname === "localhost" && referer.startsWith(portalOrigin)) &&
          !/signin-oidc|signout-callback-oidc|[?&](code|state)=/i.test(referer)
        );
      }),
    );
  });
  return traffic;
}

export async function login(page: Page, username: string, landingPath: string) {
  const password = process.env.ALISS_DEMO_PASSWORD;
  if (!password) throw new Error("ALISS_DEMO_PASSWORD is required");

  await page.goto("/");
  const signIn = page.getByRole("button", { name: "Sign in with Keycloak" });
  await expect(signIn).toBeVisible();
  const portalCookieNames = (await page.context().cookies()).map(
    (cookie) => cookie.name,
  );
  expect(portalCookieNames).toContain("aliss.portal.csrf");
  const loginRequest = page.waitForRequest((request) =>
    request.url().endsWith("/auth/login"),
  );
  const loginResponse = page.waitForResponse((response) =>
    response.url().endsWith("/auth/login"),
  );
  await signIn.click();
  expect((await loginResponse).headers()["referrer-policy"]).toBe(
    "no-referrer",
  );
  const submitted = await loginRequest;
  expect(
    new URLSearchParams(submitted.postData() ?? "").has(
      "__RequestVerificationToken",
    ),
  ).toBe(true);
  expect(submitted.headers()["origin"]).toBe(portalOrigin);
  await expect
    .poll(() => new URL(page.url()).origin === identityOrigin)
    .toBe(true);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await expect
    .poll(() => page.url() === `${portalOrigin}${landingPath}`)
    .toBe(true);
}

export async function logout(page: Page) {
  const submitted = page.waitForRequest((request) =>
    request.url().endsWith("/auth/logout"),
  );
  const redirected = page.waitForResponse((response) =>
    response.url().endsWith("/auth/logout"),
  );
  await page.getByRole("button", { name: "Sign out" }).click();
  expect((await submitted).headers()["origin"]).toBe(portalOrigin);
  expect((await redirected).headers()["referrer-policy"]).toBe("no-referrer");
  if (new URL(page.url()).hostname === "localhost") {
    const confirm = page.getByRole("button", { name: /sign out|logout|yes/i });
    if (await confirm.isVisible()) await confirm.click();
  }
  await expect
    .poll(() => page.url() === `${portalOrigin}/signed-out`)
    .toBe(true);
  await expect(page.getByRole("heading", { name: "Signed out" })).toBeVisible();
}

export async function assertCookieBoundaries(
  context: BrowserContext,
  traffic: CookieTraffic,
) {
  expect((await Promise.all(traffic.privacyChecks)).every(Boolean)).toBe(true);
  expect(traffic.callbacks.length).toBeGreaterThan(0);
  expect(
    traffic.callbacks.some((value) => /aliss\.oidc\.corr\./i.test(value)),
  ).toBe(true);
  expect(
    traffic.callbacks.some((value) => /aliss\.oidc\.nonce\./i.test(value)),
  ).toBe(true);
  expect(
    traffic.identity.every(
      (value) => !/aliss\.portal|aliss\.oidc/i.test(value),
    ),
  ).toBe(true);
  expect(
    traffic.portal.every(
      (value) =>
        !/AUTH_SESSION_ID|KEYCLOAK_IDENTITY|KEYCLOAK_SESSION|KC_RESTART/i.test(
          value,
        ),
    ),
  ).toBe(true);

  const cookies = await context.cookies(portalOrigin, identityOrigin);
  expect(
    cookies
      .filter((cookie) => cookie.name.startsWith("aliss."))
      .every((cookie) => cookie.domain === "127.0.0.1"),
  ).toBe(true);
  expect(
    cookies
      .filter((cookie) =>
        /AUTH_SESSION_ID|KEYCLOAK_IDENTITY|KEYCLOAK_SESSION|KC_RESTART/i.test(
          cookie.name,
        ),
      )
      .every((cookie) => cookie.domain === "localhost"),
  ).toBe(true);
  expect(
    cookies.some((cookie) => /aliss\.oidc\.(corr|nonce)\./i.test(cookie.name)),
  ).toBe(false);
}

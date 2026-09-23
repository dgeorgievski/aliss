import {
  expect,
  type BrowserContext,
  type Page,
  type Request,
} from "@playwright/test";

export const portalOrigin =
  process.env.ALISS_PORTAL_ORIGIN ?? "http://127.0.0.1:8080";
if (!["http://127.0.0.1:8080", "http://127.0.0.1:5173"].includes(portalOrigin))
  throw new Error("Unsupported local portal origin");
export const identityOrigin = "http://localhost:8080";

export type CookieTraffic = {
  identity: string[];
  portal: string[];
  callbacks: string[];
  privacyChecks: Promise<boolean>[];
  callbackJarChecks: Promise<boolean>[];
};

export function observeCookieTraffic(page: Page): CookieTraffic {
  const traffic: CookieTraffic = {
    identity: [],
    portal: [],
    callbacks: [],
    privacyChecks: [],
    callbackJarChecks: [],
  };
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (url.hostname === "127.0.0.1" && url.pathname === "/signin-oidc") {
      traffic.callbackJarChecks.push(
        page
          .context()
          .cookies(request.url())
          .then(
            (cookies) =>
              cookies.some((cookie) =>
                /^aliss\.oidc\.corr\./.test(cookie.name),
              ) &&
              cookies.some((cookie) =>
                /^aliss\.oidc\.nonce\./.test(cookie.name),
              ),
          ),
      );
    }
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
  let phase = "bootstrap";
  try {
    await loginInternal(page, username, landingPath, (next) => {
      phase = next;
    });
  } catch {
    throw new Error(`Interactive synthetic login failed phase=${phase}`);
  }
}

async function loginInternal(
  page: Page,
  username: string,
  landingPath: string,
  setPhase: (phase: string) => void,
) {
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
  setPhase("login-post-and-idp-redirect");
  await signIn.click();
  const submitted = await loginRequest;
  expect(
    new URLSearchParams(submitted.postData() ?? "").has(
      "__RequestVerificationToken",
    ),
  ).toBe(true);
  expect(submitted.headers()["origin"]).toBe(portalOrigin);
  await assertRedirectMetadata(page, submitted);
  await expect
    .poll(() => new URL(page.url()).origin === identityOrigin)
    .toBe(true);
  setPhase("authorization-parameters");
  const authorization = new URL(page.url());
  expect(authorization.searchParams.get("prompt") === "login").toBe(true);
  expect(
    authorization.searchParams.get("code_challenge_method") === "S256",
  ).toBe(true);
  expect(
    /^[A-Za-z0-9_-]{43}$/.test(authorization.searchParams.get("state") ?? ""),
  ).toBe(true);
  expect(
    authorization.searchParams.get("redirect_uri") ===
      `${portalOrigin}/signin-oidc`,
  ).toBe(true);
  setPhase("interactive-credentials");
  await expect(page.locator("#password")).toBeVisible();
  if (!(await page.locator("#username").isVisible())) {
    // Keycloak prompt=login can retain the existing username while requiring
    // its password. Use its explicit restart control to choose another user;
    // never accept a silent return or clear IdP cookies to fake account switch.
    await expect(page.locator("#reset-login")).toBeVisible();
    await page.locator("#reset-login").click();
    console.log(
      "interactive evidence: surviving-session-password-required=true explicit-identity-restart=true",
    );
  }
  await expect(page.locator("#username")).toBeVisible();
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  setPhase("callback-and-landing");
  await page.locator("#kc-login").click();
  await expect
    .poll(() => page.url() === `${portalOrigin}${landingPath}`)
    .toBe(true);
}

export async function logout(page: Page) {
  const submitted = page.waitForRequest((request) =>
    request.url().endsWith("/auth/logout"),
  );
  await page.getByRole("button", { name: "Sign out" }).click();
  const request = await submitted;
  expect(request.headers()["origin"]).toBe(portalOrigin);
  await assertRedirectMetadata(page, request);
  const confirm = page.getByRole("button", { name: /sign out|logout|yes/i });
  await expect
    .poll(
      async () =>
        page.url() === `${portalOrigin}/signed-out` ||
        (new URL(page.url()).hostname === "localhost" &&
          (await confirm.isVisible())),
    )
    .toBe(true);
  if (
    new URL(page.url()).hostname === "localhost" &&
    (await confirm.isVisible())
  )
    await confirm.click();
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
  if (traffic.callbacks.some((value) => value.length > 0)) {
    expect(
      traffic.callbacks.some((value) => /aliss\.oidc\.corr\./i.test(value)),
    ).toBe(true);
    expect(
      traffic.callbacks.some((value) => /aliss\.oidc\.nonce\./i.test(value)),
    ).toBe(true);
  } else {
    // WebKit omits Cookie from callback request metadata. Assert the exact
    // callback cookie jar plus a successful server-validated login instead;
    // do not label this fallback a network-header observation.
    expect(context.browser()?.browserType().name()).toBe("webkit");
    expect((await Promise.all(traffic.callbackJarChecks)).every(Boolean)).toBe(
      true,
    );
    const session = await context.request.get(`${portalOrigin}/auth/session`);
    expect((await session.json()).authenticated === true).toBe(true);
    console.log(
      `cookie evidence: callback-header-unavailable=${traffic.callbacks.length} callback-jar-present=true server-validated-session=true`,
    );
  }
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

  const cookies = await context.cookies();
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

async function assertRedirectMetadata(page: Page, request: Request) {
  const response = await request.response();
  if (response) {
    if (response.status() !== 302)
      console.log(
        `redirect diagnostic: unexpected-status=${response.status()}`,
      );
    expect(response.status()).toBe(302);
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  } else {
    // Playwright WebKit omits intermediate cross-origin redirect responses.
    // The smoke suite probes these exact server responses through a separate
    // HTTP jar; actual browser traffic still verifies no-referrer behavior.
    expect(page.context().browser()?.browserType().name()).toBe("webkit");
    console.log(
      "redirect evidence: intermediate-header-unavailable=true separate-http-policy-probe=required",
    );
  }
}

export async function revealCase(
  page: Page,
  caseId: string,
  kind: "dispatch" | "assigned",
) {
  const target =
    kind === "dispatch"
      ? page.getByRole("listitem").filter({ hasText: caseId })
      : page.getByRole("link", { name: `Case ${caseId}` });
  for (let index = 0; index < 20; index++) {
    if (await target.isVisible()) return target;
    const more = page.getByRole("button", { name: "Load more cases" });
    await expect
      .poll(
        async () =>
          (await target.isVisible()) ||
          (await more.evaluateAll((buttons) =>
            buttons.some((button) => !(button as HTMLButtonElement).disabled),
          )),
      )
      .toBe(true);
    if (await target.isVisible()) return target;
    await more.click();
  }
  throw new Error(
    "Synthetic case was not found within the bounded worklist pages",
  );
}

// Session/history suites need repeatable form state without consuming the finite
// seeded imaging catalog. Only catalog discovery and ID-to-legacy setup mapping
// are adapted here; mutation authentication/CSRF and server responses stay real.
// Actual seeded catalog association is covered by imaging.spec.ts.
export async function installWorkflowCatalog(page: Page) {
  let serial = 0;
  await page.route("**/bff/demo-studies", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            demoStudyId: "session-test-study",
            label: "Synthetic lifecycle study",
          },
        ],
      },
    }),
  );
  await page.route("**/bff/cases", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.postDataJSON()?.demoStudyId) {
      await route.continue();
      return;
    }
    await route.continue({
      postData: JSON.stringify({
        studyUid: `2.25.13.${Date.now()}.${++serial}`,
      }),
    });
  });
}

export async function selectWorkflowStudy(page: Page) {
  await page.getByLabel("Demo study").selectOption("session-test-study");
}

export async function createLegacyCase(page: Page, studyUid: string) {
  return page.evaluate(async (uid) => {
    const session = await fetch("/auth/session", { cache: "no-store" }).then(
      (r) => r.json(),
    );
    const response = await fetch("/bff/cases", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": session.antiforgeryToken,
      },
      body: JSON.stringify({ studyUid: uid }),
    });
    return { status: response.status, body: await response.json() };
  }, studyUid);
}

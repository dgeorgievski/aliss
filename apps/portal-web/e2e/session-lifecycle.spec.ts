import { expect, test, type Page } from "@playwright/test";
import {
  installWorkflowCatalog,
  selectWorkflowStudy,
  login,
  logout,
  portalOrigin,
} from "./auth-helpers";

test.beforeEach(async ({ page }) => {
  await installWorkflowCatalog(page);
  if (!process.env.ALISS_DEMO_PASSWORD)
    throw new Error("Local synthetic identity password is required");
});

async function createSyntheticCase(page: Page) {
  await selectWorkflowStudy(page);
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Case created." }),
  ).toBeVisible();
}

async function expectNoStoredState(page: Page) {
  const empty = await page.evaluate(async () => ({
    local: localStorage.length === 0,
    session: sessionStorage.length === 0,
    caches: (await caches.keys()).length === 0,
    databases: (await indexedDB.databases()).length === 0,
    workers: (await navigator.serviceWorker.getRegistrations()).length === 0,
  }));
  expect(Object.values(empty).every(Boolean)).toBe(true);
}

test("refresh and logout history discard prior workflow state", async ({
  page,
}) => {
  let backStarted = false;
  let navigatedAfterBack = false;
  let completedLogoutCallback = "";
  let restored!: (
    evidence: "document-event" | "replayed-logout-rejected",
  ) => void;
  const restoration = new Promise<
    "document-event" | "replayed-logout-rejected"
  >((resolve) => {
    restored = resolve;
  });
  page.on("request", (request) => {
    if (
      backStarted &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      navigatedAfterBack = true;
  });
  page.on("response", async (response) => {
    const request = response.request();
    if (
      !request.isNavigationRequest() ||
      request.frame() !== page.mainFrame() ||
      new URL(response.url()).pathname !== "/signout-callback-oidc"
    )
      return;
    const location = (await response.allHeaders())["location"];
    if (
      !backStarted &&
      response.status() === 302 &&
      location === `${portalOrigin}/signed-out`
    )
      completedLogoutCallback = response.url();
    else if (
      backStarted &&
      completedLogoutCallback !== "" &&
      response.url() === completedLogoutCallback &&
      response.status() === 302 &&
      location === `${portalOrigin}/error`
    )
      restored("replayed-logout-rejected");
  });
  await page.exposeBinding(
    "recordNativeHistoryEvent",
    (_source, kind: string) => {
      if (backStarted && ["pageshow", "popstate"].includes(kind)) {
        console.log(`history diagnostic: native-event=${kind}`);
        restored("document-event");
      }
    },
  );
  await page.addInitScript(() => {
    for (const kind of ["pageshow", "popstate"])
      window.addEventListener(kind, (event) => {
        if (event.isTrusted)
          void (
            window as unknown as {
              recordNativeHistoryEvent: (kind: string) => Promise<void>;
            }
          ).recordNativeHistoryEvent(kind);
      });
  });
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
  await expectNoStoredState(page);
  await page.reload();
  await expect(page.getByLabel("Demo study")).toHaveValue("");
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await createSyntheticCase(page);
  await logout(page);
  console.log(
    `history diagnostic: entries=${await page.evaluate(() => history.length)}`,
  );
  backStarted = true;
  await page.evaluate(() => history.back());
  const historyEvidence = await restoration;
  if (historyEvidence === "replayed-logout-rejected") {
    // A browser may traverse the real IdP/logout callback entry and leave the
    // signed-out document displayed instead of committing the rejected chain.
    // Require the SAME consumed callback's generic rejection, not a timeout
    // or an incidental request. Separate tests require genuine page restoration.
    expect(navigatedAfterBack).toBe(true);
    console.log(
      "history evidence: back-navigation=true consumed-logout-rejected=true",
    );
  }
  const session = await page
    .context()
    .request.get(`${portalOrigin}/auth/session`);
  expect((await session.json()).authenticated).toBe(false);
  // Inspect the actual displayed document: WebKit's locator assertion protocol
  // can wait for a pending history navigation that never commits after replay.
  expect(await page.getByLabel("Demo study").count()).toBe(0);
  expect(await page.getByText(/Case created\./).count()).toBe(0);
});

test("same-tab identity switch discards prior workflow state", async ({
  page,
}) => {
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
  await logout(page);
  await login(page, "administrator-a", "/no-workflow");
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
  await expectNoStoredState(page);
  await logout(page);
});

test("another open tab revalidates after logout", async ({ page, context }) => {
  await login(page, "clinic-user-a", "/create");
  const other = await context.newPage();
  await installWorkflowCatalog(other);
  await other.goto(`${portalOrigin}/create`);
  await createSyntheticCase(other);
  await page.bringToFront();
  await logout(page);
  // Headless engines may keep both pages visible; this proves open-tab
  // invalidation, not an observed OS visibility transition.
  await other.bringToFront();
  await expect(
    other.getByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await expect(other.getByLabel("Demo study")).toHaveCount(0);
  await expect(other.getByText(/Case created\./)).toHaveCount(0);
  await other.close();
});

test("a real server 401 clears the expired-session form without navigation", async ({
  page,
  context,
}) => {
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
  await page.reload();
  await selectWorkflowStudy(page);
  // Losing the browser session exercises the real server denial without
  // changing the fixed server lifetime or mocking a successful session.
  await context.clearCookies({ name: "aliss.portal.session" });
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
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await expectNoStoredState(page);
});

test("history restoration revalidates after another tab signs out", async ({
  page,
  context,
}, testInfo) => {
  let persistedRestoration = false;
  await page.exposeBinding(
    "recordHistoryRestoration",
    (_source, persisted: boolean) => {
      persistedRestoration ||= persisted;
    },
  );
  await page.addInitScript(() => {
    window.addEventListener("pageshow", (event) => {
      const recorder = (
        window as unknown as {
          recordHistoryRestoration: (persisted: boolean) => Promise<void>;
        }
      ).recordHistoryRestoration;
      void recorder(event.persisted);
    });
  });
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
  // Full document navigation permits an actual engine BFCache restoration;
  // no synthetic PageTransitionEvent is used as evidence of cache support.
  await page.goto("/signed-out");
  const other = await context.newPage();
  await installWorkflowCatalog(other);
  await other.goto(`${portalOrigin}/create`);
  await logout(other);
  await page.goBack({ waitUntil: "commit" });
  await expect(
    page.getByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
  testInfo.annotations.push({
    type: "actual-bfcache-restoration",
    description: String(persistedRestoration),
  });
  console.log(
    `history evidence: restored-persisted=${persistedRestoration} prior-user-content-cleared=true`,
  );
  await other.close();
});

test("open tab discards previous identity when another tab switches account", async ({
  page,
  context,
}) => {
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
  const other = await context.newPage();
  await installWorkflowCatalog(other);
  await other.goto(`${portalOrigin}/create`);
  await logout(other);
  await login(other, "administrator-a", "/no-workflow");
  await page.bringToFront();
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
  await expectNoStoredState(page);
  await other.close();
});

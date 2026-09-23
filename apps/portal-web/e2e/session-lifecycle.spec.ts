import { expect, test, type Page } from "@playwright/test";
import { login, logout, portalOrigin } from "./auth-helpers";

test.beforeEach(() => {
  if (!process.env.ALISS_DEMO_PASSWORD)
    throw new Error("Local synthetic identity password is required");
});

async function createSyntheticCase(page: Page) {
  await page
    .getByLabel("Synthetic Study UID")
    .fill(`2.25.13.${Date.now()}.${Math.floor(Math.random() * 1000000)}`);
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
  let restored!: () => void;
  const restoration = new Promise<void>((resolve) => {
    restored = resolve;
  });
  await page.exposeBinding(
    "recordNativeHistoryEvent",
    (_source, kind: string) => {
      if (backStarted && ["pageshow", "popstate"].includes(kind)) {
        console.log(`history diagnostic: native-event=${kind}`);
        restored();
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
  await expect(page.getByLabel("Synthetic Study UID")).toHaveValue("");
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await createSyntheticCase(page);
  await logout(page);
  console.log(
    `history diagnostic: entries=${await page.evaluate(() => history.length)}`,
  );
  backStarted = true;
  await page.evaluate(() => history.back());
  await restoration;
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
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
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
  await expectNoStoredState(page);
  await logout(page);
});

test("another open tab revalidates after logout", async ({ page, context }) => {
  await login(page, "clinic-user-a", "/create");
  const other = await context.newPage();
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
  await expect(other.getByLabel("Synthetic Study UID")).toHaveCount(0);
  await expect(other.getByText(/Case created\./)).toHaveCount(0);
  await other.close();
});

test("a real server 401 clears the expired-session form without navigation", async ({
  page,
  context,
}) => {
  await login(page, "clinic-user-a", "/create");
  await createSyntheticCase(page);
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
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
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
  await other.goto(`${portalOrigin}/create`);
  await logout(other);
  await page.goBack({ waitUntil: "commit" });
  await expect(
    page.getByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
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
  await other.goto(`${portalOrigin}/create`);
  await logout(other);
  await login(other, "administrator-a", "/no-workflow");
  await page.bringToFront();
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  await expect(page.getByText(/Case created\./)).toHaveCount(0);
  await expect(page.getByLabel("Synthetic Study UID")).toHaveCount(0);
  await expectNoStoredState(page);
  await other.close();
});

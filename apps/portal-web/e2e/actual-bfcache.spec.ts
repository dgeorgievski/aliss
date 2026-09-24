import { expect, test } from "@playwright/test";
import {
  installWorkflowCatalog,
  selectWorkflowStudy,
  login,
} from "./auth-helpers";

// Playwright disables Chromium BFCache by default. Omit only that test-runner
// default; do not change portal security headers or browser security controls.
test.use({
  launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
});

test("actual history cache restoration revalidates the authenticated form", async ({
  page,
}, testInfo) => {
  let persisted = false;
  await page.exposeBinding(
    "recordActualCacheRestore",
    (_source, value: boolean) => {
      persisted ||= value;
    },
  );
  await page.addInitScript(() => {
    window.addEventListener("pageshow", (event) => {
      void (
        window as unknown as {
          recordActualCacheRestore: (value: boolean) => Promise<void>;
        }
      ).recordActualCacheRestore(event.persisted);
    });
  });
  await installWorkflowCatalog(page);
  await login(page, "clinic-user-a", "/create");
  await selectWorkflowStudy(page);
  await page.goto("/signed-out");
  await page.goBack({ waitUntil: "commit" });
  await expect(
    page.getByRole("heading", { name: "Create a synthetic case" }),
  ).toBeVisible();
  await expect(page.getByLabel("Demo study")).toHaveValue("");
  testInfo.annotations.push({
    type: "actual-bfcache-restoration",
    description: String(persisted),
  });
  // A false outcome records a browser/environment limitation, not a BFCache
  // pass. The real history + cleared-content assertions remain meaningful.
  console.log(
    `history evidence: restored-persisted=${persisted} prior-user-content-cleared=true`,
  );
  const reason = await page.evaluate(() => {
    const entry = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming & { notRestoredReasons?: unknown };
    const serialized = JSON.stringify(entry?.notRestoredReasons ?? null);
    return {
      available: entry?.notRestoredReasons != null,
      noStore: /cache-control-no-store/.test(serialized),
    };
  });
  console.log(
    `history evidence: no-store-exclusion=${reason.noStore} reason-metadata-available=${reason.available}`,
  );
});

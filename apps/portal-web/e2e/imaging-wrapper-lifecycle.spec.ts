import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Exercise the checked-out wrapper in real browser engines without changing the
// live image/runtime. All responses are synthetic; this is not a real TTL test.
const wrapper = readFileSync(
  new URL("../../viewer-ohif/wrapper.js", import.meta.url),
  "utf8",
);
const html = readFileSync(
  new URL("../../viewer-ohif/wrapper.html", import.meta.url),
  "utf8",
);
for (const event of ["focus", "pageshow", "watchdog"] as const) {
  test(`actual wrapper clears wall-only expiry through ${event}`, async ({
    page,
  }) => {
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/images/wrapper.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: wrapper,
        });
      if (path === "/images")
        return route.fulfill({ contentType: "text/html", body: html });
      if (path === "/auth/session")
        return route.fulfill({
          json: {
            authenticated: true,
            role: "radiologist",
            sessionEpoch: "synthetic-clock-epoch",
            expiresInSeconds: 10,
          },
        });
      if (path.startsWith("/bff/"))
        return route.fulfill({ json: { studyUid: "1.2.3" } });
      if (path === "/ohif/viewer")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Synthetic child</title><canvas></canvas>",
        });
      return route.fulfill({ body: "" });
    });
    await page.clock.setSystemTime(Date.now());
    await page.goto("/images?case=18000000-0000-0000-0000-000000000088");
    await expect(page.locator("iframe")).toHaveCount(1);
    const before = await page.evaluate(() => ({
      wall: Date.now(),
      monotonic: performance.now(),
    }));
    await page.clock.setSystemTime(before.wall + 11000);
    if (event !== "watchdog")
      await page.evaluate((name) => dispatchEvent(new Event(name)), event);
    await expect(page.locator("iframe")).toHaveCount(0, { timeout: 3000 });
    // Confirm that teardown did not wait for the original 9-second timer.
    expect(
      (await page.evaluate(() => performance.now())) - before.monotonic,
    ).toBeLessThan(4000);
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(page.locator("iframe")).toHaveCount(0);
  });
}

import { expect, test } from "@playwright/test";
import { prepareImagingCase, openImaging } from "./imaging-helpers";

// Real server ticket deadline. No fake clocks, TTL override, cookie deletion or restart.
test("idle displayed image clears at fixed session expiry and retrieval is denied", async ({
  page,
}) => {
  test.setTimeout(960000);
  const caseId = await prepareImagingCase(page);
  await openImaging(page, caseId);
  const deadline = await page.evaluate(async () => {
    const s = await fetch("/auth/session", { cache: "no-store" }).then((r) =>
      r.json(),
    );
    return Date.now() + s.expiresInSeconds * 1000;
  });
  const started = Date.now();
  expect(deadline - started).toBeGreaterThan(850000);
  console.log("imaging-expiry started=true real-ticket=true");
  // Playwright observes DOM only; the idle viewer issues no keepalive/revalidation request.
  await expect(page.locator("iframe")).toHaveCount(0, { timeout: 925000 });
  expect(Date.now()).toBeGreaterThan(deadline - 5000);
  await page.waitForTimeout(Math.max(0, deadline - Date.now() + 1500));
  const status = await page.evaluate(
    async (id) =>
      (await fetch(`/bff/cases/${id}/images`, { cache: "no-store" })).status,
    caseId,
  );
  expect(status).toBe(401);
  console.log("imaging-expiry cleared=true subsequent-request401=true");
});

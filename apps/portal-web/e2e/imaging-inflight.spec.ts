import { expect, test } from "@playwright/test";
import { prepareImagingCase } from "./imaging-helpers";
import { logout } from "./auth-helpers";

test("logout removes an image runtime with pending pixel requests", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const caseId = await prepareImagingCase(page);
  const control = await context.newPage();
  await control.goto("/assigned");
  await expect(control.getByRole("button", { name: "Sign out" })).toBeVisible();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = 0;
  await page.route("**/frames/1", async (route) => {
    pending++;
    await held;
    await route.continue().catch(() => {});
  });
  await page.bringToFront();
  await page.goto(`/images?case=${caseId}`);
  await expect.poll(() => pending).toBeGreaterThan(0);
  await logout(control);
  await expect(page.locator("iframe")).toHaveCount(0);
  release();
  await page.waitForTimeout(500);
  await expect(page.locator("iframe")).toHaveCount(0);
  expect((await page.request.get(`/bff/cases/${caseId}/images`)).status()).toBe(
    401,
  );
});

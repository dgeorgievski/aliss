import { expect, test } from "@playwright/test";
import { prepareImagingCase, openImaging, pixelState } from "./imaging-helpers";
import { login, logout } from "./auth-helpers";

test("assigned synthetic images show orientation and respond to navigation zoom pan window-level", async ({
  page,
}) => {
  test.setTimeout(120000);
  const caseId = await prepareImagingCase(page);
  const paths: string[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.includes("/frames/") && response.status() === 200)
      paths.push(url.pathname);
  });
  const viewer = await openImaging(page, caseId);
  const canvas = viewer.locator("canvas").first();
  expect((await pixelState(canvas)).bright).toBeGreaterThan(5000);
  await expect(
    viewer.locator(".orientation-marker-value").filter({ hasText: /^[AR]$/ }),
  ).toHaveCount(2);
  await expect.poll(() => new Set(paths).size).toBe(2);
  const box = await canvas.boundingBox();
  if (!box) throw new Error("viewport-not-visible");
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  let prior = (await pixelState(canvas)).hash;
  // OHIF presents CR/DX single-image display sets; navigate through its thumbnails.
  const thumbnails = viewer.locator('[data-cy="study-browser-thumbnail"]');
  await expect(thumbnails).toHaveCount(2);
  // First-visit OHIF onboarding uses a modal overlay; dismiss through its
  // native control before exercising the normal viewer interactions.
  const skipTour = viewer.getByRole("button", {
    name: "Skip all",
    exact: true,
  });
  if (await skipTour.isVisible()) await skipTour.click();
  await thumbnails.last().dblclick({ timeout: 10000 });
  await page.waitForTimeout(200);
  if ((await pixelState(canvas)).hash === prior)
    await thumbnails.first().dblclick();
  await expect
    .poll(async () => (await pixelState(canvas)).hash)
    .not.toBe(prior);
  for (const tool of ["Zoom", "Pan", "WindowLevel"]) {
    await viewer.locator(`[data-cy="${tool}"]`).click();
    prior = (await pixelState(canvas)).hash;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 45, y + 55, { steps: 12 });
    await page.mouse.up();
    await expect
      .poll(async () => (await pixelState(canvas)).hash)
      .not.toBe(prior);
  }
  await expect(viewer.locator('[data-cy="Layout"]')).toBeHidden();
  console.log(
    "imaging-tools image-count2=true orientation=true navigation=true zoom=true pan=true windowlevel=true",
  );
});

test("logout initiation destroys visible runtime before server request completes", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const caseId = await prepareImagingCase(page);
  const control = await context.newPage();
  await control.goto("/assigned");
  await expect(control.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.bringToFront();
  await openImaging(page, caseId);
  await expect(
    page.frameLocator("iframe").locator("canvas").first(),
  ).toBeVisible({ timeout: 30000 });
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await control.route("**/auth/logout", async (route) => {
    await pending;
    await route.continue();
  });
  await control
    .locator('form[action="/auth/logout"]')
    .evaluate((form) => (form as HTMLFormElement).requestSubmit());
  await expect(page.locator("iframe")).toHaveCount(0);
  release();
  const confirm = control.getByRole("button", { name: /sign out|logout|yes/i });
  await expect
    .poll(
      async () =>
        new URL(control.url()).pathname === "/signed-out" ||
        (new URL(control.url()).hostname === "localhost" &&
          (await confirm.isVisible())),
    )
    .toBe(true);
  if (
    new URL(control.url()).hostname === "localhost" &&
    (await confirm.isVisible())
  )
    await confirm.click();
  await expect(control).toHaveURL(/\/signed-out$/);
  await expect(
    control.getByRole("heading", { name: "Signed out", exact: true }),
  ).toBeVisible();
  expect((await page.request.get(`/bff/cases/${caseId}/images`)).status()).toBe(
    401,
  );
  console.log(
    "imaging-lifecycle logout-start-clears=true later-request401=true",
  );
});

test("account switch and standalone child entry cannot display previous study", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  const caseId = await prepareImagingCase(page);
  const control = await context.newPage();
  await control.goto("/assigned");
  await expect(control.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.bringToFront();
  await openImaging(page, caseId);
  const child = await page.locator("iframe").getAttribute("src");
  if (!child) throw new Error("child-missing");
  await logout(control);
  await login(control, "radiologist-a-2", "/assigned");
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.goto(`/images?case=${caseId}`);
  await expect(page.getByRole("status")).toHaveText(
    "Images cleared. Return to the case to reopen.",
  );
  expect((await page.request.get(`/bff/cases/${caseId}/images`)).status()).toBe(
    404,
  );
  await page.goto(child);
  await expect(page).toHaveURL(/\/assigned$/);
  await expect(page.locator("canvas")).toHaveCount(0);
  console.log(
    "imaging-lifecycle account-switch-denied=true direct-child-guard=true",
  );
});

test("hidden and restored pages rebuild the viewer rather than retaining pixels", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const caseId = await prepareImagingCase(page);
  const other = await context.newPage();
  await other.goto("/assigned");
  await expect(other.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.bringToFront();
  await openImaging(page, caseId);
  const original = await page.locator("iframe").elementHandle();
  await other.bringToFront();
  // Headless visibility support differs; pagehide is a real navigation boundary in all engines.
  await page.goto("/assigned");
  await page.goBack();
  await page.bringToFront();
  await expect(
    page.frameLocator("iframe").locator("canvas").first(),
  ).toBeVisible({ timeout: 30000 });
  expect(
    await original
      ?.evaluate((element) => element.isConnected)
      .catch(() => false),
  ).toBe(false);
  console.log("imaging-lifecycle history-restored=fresh-runtime");
});

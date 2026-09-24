import { expect, test } from "@playwright/test";
import { login } from "./auth-helpers";
import { openImaging, prepareImagingCase } from "./imaging-helpers";

test("browser image routes deny anonymous another assignee and another clinic", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const caseId = await prepareImagingCase(page);
  const paths = new Set<string>();
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      response.status() === 200 &&
      (path.endsWith("/metadata") || path.endsWith("/frames/1"))
    )
      paths.add(path);
  });
  const viewer = await openImaging(page, caseId);
  await expect.poll(() => paths.size).toBe(3);
  const config = await viewer
    .locator("body")
    .evaluate(() =>
      JSON.stringify((window as unknown as { config: unknown }).config),
    );
  expect(config).not.toMatch(
    /orthanc|authorization|basic |password|credential/i,
  );
  for (const actor of [null, "radiologist-a-2", "radiologist-b-1"] as const) {
    const context = await browser.newContext();
    const denied = await context.newPage();
    if (actor) await login(denied, actor, "/assigned");
    for (const path of paths) {
      const result = await context.request.get(`http://127.0.0.1:8080${path}`);
      expect(result.status()).toBe(actor ? 404 : 401);
    }
    await context.close();
  }
});

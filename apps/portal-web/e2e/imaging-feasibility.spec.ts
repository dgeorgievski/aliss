import { expect, test } from "@playwright/test";
import { openImaging, pixelState, prepareImagingCase } from "./imaging-helpers";

test("minimal authorized OHIF rendering proof", async ({ page }) => {
  test.setTimeout(90000);
  const caseId = await prepareImagingCase(page);
  let metadata = false;
  let pixels = false;
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (response.status() === 200 && path.endsWith("/metadata"))
      metadata = true;
    if (response.status() === 200 && path.endsWith("/frames/1")) pixels = true;
  });
  const viewer = await openImaging(page, caseId);
  const state = await pixelState(viewer.locator("canvas").first());
  expect(state.bright).toBeGreaterThan(5000);
  expect(metadata && pixels).toBe(true);
  console.log(
    "feasibility rendered=true authorized-metadata=true authorized-pixels=true",
  );
});

import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { prepareImagingCase, openImaging, pixelState } from "./imaging-helpers";
import { login } from "./auth-helpers";

// Real public pixels are never a default automated fixture.
test.skip(
  process.env.ALISS_PUBLIC_RADIOGRAPH_SMOKE !== "1",
  "Explicit local public-fixture smoke only",
);
const manifest = JSON.parse(
  readFileSync(
    new URL(
      "../../../fixtures/xray/public-radiograph/manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

test("public radiograph portal flow, MONOCHROME1 reference, tools and denied access", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const study = manifest.studies[0];
  const caseId = await prepareImagingCase(
    page,
    study.catalog_id,
    study.study_uid,
  );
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
  await expect.poll(() => paths.size).toBe(2);
  const canvas = viewer.locator("canvas").first();
  // Compare the actual screen raster against unchanged raw stored pixels through
  // the authorized frame endpoint. Fit-to-window OHIF maps the same center/scale.
  // MONOCHROME1 requires inverse correlation (not merely a non-black canvas).
  const framePath = [...paths].find((path) => path.endsWith("/frames/1"))!;
  const correlation = await canvas.evaluate(async (node, path) => {
    const response = await fetch(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // DICOMweb multipart: locate binary part after its header delimiter.
    let start = -1;
    for (let i = 0; i < Math.min(bytes.length, 4096) - 3; i++) {
      if (
        bytes[i] === 13 &&
        bytes[i + 1] === 10 &&
        bytes[i + 2] === 13 &&
        bytes[i + 3] === 10
      ) {
        start = i + 4;
        break;
      }
    }
    if (start < 0) throw new Error("frame-header-missing");
    const raw = new DataView(bytes.buffer, start, 7532800);
    const source = node as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const context = copy.getContext("2d")!;
    context.drawImage(source, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    const scale = Math.min(copy.width / 1760, copy.height / 2140);
    const left = (copy.width - 1760 * scale) / 2,
      top = (copy.height - 2140 * scale) / 2;
    let n = 0,
      sx = 0,
      sy = 0,
      sxx = 0,
      syy = 0,
      sxy = 0;
    for (let row = 200; row < 1940; row += 80)
      for (let col = 180; col < 1580; col += 80) {
        const x = raw.getUint16((row * 1760 + col) * 2, true);
        const y =
          pixels[
            (Math.round(top + row * scale) * copy.width +
              Math.round(left + col * scale)) *
              4
          ];
        n++;
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
      }
    return (
      (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy))
    );
  }, framePath);
  expect(correlation).toBeLessThan(-0.9);
  const tour = viewer.getByRole("button", { name: "Skip all", exact: true });
  if (await tour.isVisible()) await tour.click();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("viewport-not-visible");
  for (const tool of ["WindowLevel", "Zoom", "Pan"]) {
    await viewer.locator(`[data-cy="${tool}"]`).click();
    const prior = (await pixelState(canvas)).hash;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 45,
      box.y + box.height / 2 + 55,
      { steps: 12 },
    );
    await page.mouse.up();
    await expect
      .poll(async () => (await pixelState(canvas)).hash)
      .not.toBe(prior);
  }
  for (const actor of [null, "radiologist-a-2", "radiologist-b-1"] as const) {
    const context = await browser.newContext();
    const denied = await context.newPage();
    if (actor) await login(denied, actor, "/assigned");
    for (const path of paths)
      expect(
        (await context.request.get(`http://127.0.0.1:8080${path}`)).status(),
      ).toBe(actor ? 404 : 401);
    await context.close();
  }
  const clinicContext = await browser.newContext();
  const clinic = await clinicContext.newPage();
  await login(clinic, "clinic-user-a", "/create");
  const duplicate = await clinic.evaluate(async (demoStudyId) => {
    const session = await (await fetch("/auth/session")).json();
    const response = await fetch("/bff/cases", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": session.antiforgeryToken,
      },
      body: JSON.stringify({ demoStudyId }),
    });
    return { status: response.status, code: (await response.json()).code };
  }, study.catalog_id);
  expect(duplicate).toEqual({ status: 409, code: "duplicate-case" });
  await clinicContext.close();
  console.log(
    "public-radiograph polarity-reference=true windowlevel=true zoom=true pan=true assigned=true unassigned-denied=true cross-clinic-denied=true anonymous-denied=true",
  );
});

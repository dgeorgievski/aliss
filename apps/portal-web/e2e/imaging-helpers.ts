import {
  expect,
  type Page,
  type FrameLocator,
  type Locator,
} from "@playwright/test";
import { login, logout, revealCase } from "./auth-helpers";

export async function prepareImagingCase(page: Page): Promise<string> {
  await login(page, "radiologist-a-1", "/assigned");
  const existing = await page.evaluate(async () => {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let count = 0; count < 64; count++) {
      const suffix: string = cursor
        ? `&cursor=${encodeURIComponent(cursor)}`
        : "";
      const response = await fetch(
        `/bff/cases/assigned-to-me?limit=50${suffix}`,
      );
      if (!response.ok) throw new Error("assigned-list-unavailable");
      const data = await response.json();
      ids.push(...data.items.map((item: { caseId: string }) => item.caseId));
      cursor = data.nextCursor;
      if (!cursor) break;
    }
    for (const id of ids.reverse()) {
      if ((await fetch(`/bff/cases/${id}/images`)).ok) return id;
    }
    return null;
  });
  if (existing) return existing;
  await logout(page);
  await login(page, "clinic-user-a", "/create");
  await expect(page.getByLabel("Demo study")).toBeEnabled();
  const options = page.getByLabel("Demo study").locator("option");
  await expect(options).toHaveCount(2);
  await page.getByLabel("Demo study").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  const created = page.getByRole("status").filter({ hasText: "Case created" });
  await expect(created).toBeVisible();
  const caseId = (await created.textContent())?.match(
    /[0-9a-f]{8}-[0-9a-f-]{27,}/i,
  )?.[0];
  if (!caseId) throw new Error("opaque-case-reference-missing");
  await logout(page);
  await login(page, "dispatcher-a", "/dispatch");
  const row = await revealCase(page, caseId, "dispatch");
  await row
    .getByLabel("Eligible radiologist")
    .selectOption({ label: "Synthetic Radiologist A1" });
  await row.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByRole("status")).toHaveText("Case assigned.");
  await logout(page);
  await login(page, "radiologist-a-1", "/assigned");
  return caseId;
}

export async function openImaging(
  page: Page,
  caseId: string,
): Promise<FrameLocator> {
  await page.goto(`/cases/${caseId}`);
  await page.getByRole("link", { name: "Open images" }).click();
  const viewer = page.frameLocator("iframe");
  await expect(viewer.locator("canvas").first()).toBeVisible({
    timeout: 30000,
  });
  await expect
    .poll(
      async () => (await pixelState(viewer.locator("canvas").first())).range,
      { timeout: 15000 },
    )
    .toBeGreaterThan(100);
  return viewer;
}

export async function pixelState(canvas: Locator) {
  return canvas.evaluate((node) => {
    const source = node as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const context = copy.getContext("2d")!;
    context.drawImage(source, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    let min = 255,
      max = 0,
      bright = 0,
      hash = 2166136261;
    for (let i = 0; i < pixels.length; i += 4) {
      min = Math.min(min, pixels[i]);
      max = Math.max(max, pixels[i]);
      if (pixels[i] > 80) bright++;
      hash = Math.imul(hash ^ pixels[i], 16777619);
    }
    return {
      width: copy.width,
      height: copy.height,
      range: max - min,
      bright,
      hash: hash >>> 0,
    };
  });
}

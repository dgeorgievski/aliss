import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { login, logout, revealCase } from "./auth-helpers";
import { openImaging, pixelState } from "./imaging-helpers";

const root = resolve(import.meta.dirname, "../../..");
const fixtures = resolve(root, ".local/upload-checks");
const manifest = JSON.parse(
  readFileSync(resolve(fixtures, "manifest.json"), "utf8"),
);
const files = (name: string) =>
  manifest.studies[name].files.map((f: { file: string }) =>
    resolve(fixtures, f.file),
  ) as string[];

function compose(args: string[], input: string) {
  if (
    !/^aliss25-(rehearsal|qas)(-[a-z0-9-]+)?$/.test(
      process.env.COMPOSE_PROJECT_NAME ?? "",
    )
  )
    throw new Error(
      "Dedicated rehearsal or QAS project required for upload probes",
    );
  return execFileSync(resolve(root, "scripts/compose-local.sh"), args, {
    cwd: root,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}
function sql(input: string) {
  return compose(
    [
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      "aliss_app",
      "-d",
      "aliss",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
    ],
    input,
  );
}
function archiveHashes(studyUid: string): string[] {
  return JSON.parse(
    compose(
      [
        "exec",
        "-T",
        "api",
        "python3",
        "-c",
        readFileSync(
          resolve(root, "scripts/imaging/probe_upload_archive.py"),
          "utf8",
        ),
      ],
      JSON.stringify({ studyUid }),
    ),
  );
}

async function headers(page: Page) {
  const session = await page.evaluate(async () =>
    (await fetch("/auth/session")).json(),
  );
  return {
    Origin: "http://127.0.0.1:8080",
    "X-CSRF-TOKEN": session.antiforgeryToken as string,
  };
}
async function start(page: Page) {
  const response = await page.request.post("/bff/uploads", {
    headers: await headers(page),
    data: {},
  });
  expect(response.status()).toBe(201);
  return (await response.json()).uploadId as string;
}
async function submit(page: Page, id: string, paths: string[], csrf = true) {
  const form = new FormData();
  for (const path of paths)
    form.append(
      "files",
      new Blob([new Uint8Array(readFileSync(path))]),
      "image.dcm",
    );
  return page.request.post(`/bff/uploads/${id}/files`, {
    headers: csrf ? await headers(page) : { Origin: "http://127.0.0.1:8080" },
    multipart: form,
    timeout: 130000,
  });
}
async function assign(page: Page, caseId: string) {
  await logout(page);
  await login(page, "dispatcher-a", "/dispatch");
  const row = await revealCase(page, caseId, "dispatch");
  await row
    .getByLabel("Eligible radiologist")
    .selectOption({ label: "Synthetic Radiologist A1" });
  await row.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Case assigned.");
  await logout(page);
  await login(page, "radiologist-a-1", "/assigned");
}
async function browserUpload(page: Page, paths: string[], drop: boolean) {
  await page.getByRole("link", { name: "Upload study", exact: true }).click();
  if (drop) {
    const payload = paths.map((path) => readFileSync(path).toString("base64"));
    await page.getByLabel("DICOM file drop area").evaluate((node, data) => {
      const transfer = new DataTransfer();
      for (const bytes of data)
        transfer.items.add(
          new File(
            [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
            "image.dcm",
            { type: "application/dicom" },
          ),
        );
      node.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        }),
      );
    }, payload);
  } else
    await page.getByLabel("DICOM files", { exact: true }).setInputFiles(paths);
  const started = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/bff/uploads" &&
      r.request().method() === "POST",
  );
  const completed = page.waitForResponse(
    (r) =>
      /\/bff\/uploads\/[^/]+\/files$/.test(new URL(r.url()).pathname) &&
      r.request().method() === "POST",
    { timeout: 130000 },
  );
  void completed.catch(() => {});
  await page
    .getByRole("button", { name: "Upload selected files", exact: true })
    .click();
  expect((await started).status()).toBe(201);
  const response = await completed;
  expect(response.ok()).toBe(true);
  const result = await response.json();
  expect(result.status).toBe("ready");
  await expect(
    page.getByRole("button", { name: "Create case", exact: true }),
  ).toBeEnabled();
  return result;
}
async function createFromUi(page: Page) {
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  const created = page.getByRole("status").filter({ hasText: "Case created" });
  await expect(created).toBeVisible();
  const id = (await created.textContent())?.match(
    /[0-9a-f]{8}-[0-9a-f-]{27,}/i,
  )?.[0];
  if (!id) throw new Error("opaque-case-reference-missing");
  return id;
}

test("interrupted multipart batch stays private and whole-batch retry succeeds", async ({
  page,
}) => {
  test.skip(
    process.env.ALISS_UPLOAD_FAULT_CHECK !== "1",
    "Dedicated local interruption check only",
  );
  test.setTimeout(90000);
  await login(page, "clinic-user-a", "/create");
  const id = await start(page),
    boundary = "aliss-synthetic-interruption";
  const chunks: Buffer[] = [];
  for (const path of files("limits"))
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="image.dcm"\r\nContent-Type: application/dicom\r\n\r\n`,
      ),
      readFileSync(path),
      Buffer.from("\r\n"),
    );
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(chunks);
  const cookie = (await page.context().cookies("http://127.0.0.1:8080"))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  const mutationHeaders = await headers(page);
  await new Promise<void>((resolve) => {
    const request = httpRequest(
      {
        hostname: "127.0.0.1",
        port: 8080,
        path: `/bff/uploads/${id}/files`,
        method: "POST",
        headers: {
          ...mutationHeaders,
          Cookie: cookie,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
      },
      (response) => response.resume(),
    );
    request.on("error", () => resolve());
    request.write(body.subarray(0, chunks[0].length + chunks[1].length + 4096));
    setTimeout(() => {
      request.destroy();
      resolve();
    }, 200);
  });
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/bff/uploads/${id}`)).json()).status,
      { timeout: 15000 },
    )
    .toBe("failed");
  expect(archiveHashes(manifest.studies.limits.studyUid)).toEqual([]);
  const retried = await submit(page, id, files("limits"));
  expect(retried.ok()).toBe(true);
  expect((await retried.json()).status).toBe("ready");
  expect(archiveHashes(manifest.studies.limits.studyUid)).toHaveLength(2);
  console.log("interrupted-transfer-private=true exact-whole-batch-retry=true");
});

test("Chrome picker uploads two instances, assignment, navigation, denials and clearing", async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  await login(page, "clinic-user-a", "/create");
  const uploaded = await browserUpload(page, files("journey"), false);
  const originalHashes =
    process.env.ALISS_UPLOAD_FAULT_CHECK === "1"
      ? archiveHashes(manifest.studies.journey.studyUid)
      : null;
  for (const altered of [
    [resolve(fixtures, "journey-conflicting.dcm"), files("journey")[1]],
    [...files("journey"), resolve(fixtures, "journey-extra.dcm")],
  ]) {
    expect((await submit(page, uploaded.uploadId, altered)).status()).toBe(409);
    const separate = await start(page);
    expect((await submit(page, separate, altered)).status()).toBe(409);
  }
  if (originalHashes)
    expect(archiveHashes(manifest.studies.journey.studyUid)).toEqual(
      originalHashes,
    );
  const repeat = await submit(page, uploaded.uploadId, files("journey"));
  expect(repeat.ok()).toBe(true);
  expect((await repeat.json()).demoStudyId).toBe(uploaded.demoStudyId);
  const caseId = await createFromUi(page);
  const duplicate = await page.request.post("/bff/cases", {
    headers: await headers(page),
    data: { demoStudyId: uploaded.demoStudyId },
  });
  expect(duplicate.status()).toBe(409);
  await assign(page, caseId);
  const paths = new Set<string>();
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (
      r.status() === 200 &&
      (path.endsWith("/metadata") || path.endsWith("/frames/1"))
    )
      paths.add(path);
  });
  const viewer = await openImaging(page, caseId);
  await expect.poll(() => paths.size).toBe(3);
  const canvas = viewer.locator("canvas").first();
  const before = (await pixelState(canvas)).hash;
  const skip = viewer.getByRole("button", { name: "Skip all", exact: true });
  if (await skip.isVisible()) await skip.click();
  const thumbs = viewer.locator('[data-cy="study-browser-thumbnail"]');
  await expect(thumbs).toHaveCount(2);
  await thumbs.last().dblclick();
  if ((await pixelState(canvas)).hash === before)
    await thumbs.first().dblclick();
  await expect
    .poll(async () => (await pixelState(canvas)).hash)
    .not.toBe(before);
  for (const actor of [null, "radiologist-a-2", "radiologist-b-1"]) {
    const context = await browser.newContext();
    const denied = await context.newPage();
    if (actor) await login(denied, actor, "/assigned");
    for (const path of paths)
      expect(
        (await context.request.get(`http://127.0.0.1:8080${path}`)).status(),
      ).toBe(actor ? 404 : 401);
    await context.close();
  }
  await page.bringToFront();
  await page.goto("/assigned");
  await logout(page);
  await login(page, "clinic-user-a-2", "/create");
  expect(
    (await page.request.get(`/bff/uploads/${uploaded.uploadId}`)).status(),
  ).toBe(404);
  await page.getByRole("link", { name: "Upload study", exact: true }).click();
  await expect(page.getByLabel("DICOM files", { exact: true })).toHaveValue("");
  await expect(page.locator("canvas,iframe")).toHaveCount(0);
  console.log(
    "upload-picker=true two-instances=true navigation=true assignment=true metadata-pixel-denials=true account-clear=true",
  );
});

test("failed publication retains private archive and durable claims; exact retry publishes once", async ({
  page,
}) => {
  test.skip(
    process.env.ALISS_UPLOAD_FAULT_CHECK !== "1",
    "Dedicated local database fault check only",
  );
  test.setTimeout(120000);
  await login(page, "clinic-user-a", "/create");
  const id = await start(page);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  sql(
    "create function aliss25_reject_ready() returns trigger language plpgsql as $$ begin if NEW.outcome='ready' then raise exception 'synthetic-publication-fault'; end if; return NEW; end $$; create trigger aliss25_reject_ready before insert on upload_events for each row execute function aliss25_reject_ready();",
  );
  let before: string[] = [];
  try {
    expect((await submit(page, id, files("fault"))).status()).toBe(503);
    const failed = await (await page.request.get(`/bff/uploads/${id}`)).json();
    expect(failed.status).toBe("failed");
    expect(failed.demoStudyId).toBeNull();
    expect(
      sql(`select count(*) from upload_uid_claims where upload_id='${id}';`),
    ).toBe("4");
    expect(
      sql(
        `select count(*) from study_uploads u join demo_studies d on d.catalog_id=u.catalog_id where u.upload_id='${id}';`,
      ),
    ).toBe("0");
    before = archiveHashes(manifest.studies.fault.studyUid);
    expect(before).toHaveLength(2);
    expect(
      (
        await page.request.post("/bff/cases", {
          headers: await headers(page),
          data: { studyUid: manifest.studies.fault.studyUid },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await page.request.post("/bff/cases", {
          headers: await headers(page),
          data: { demoStudyId: id },
        })
      ).status(),
    ).toBe(404);
  } finally {
    sql(
      "drop trigger if exists aliss25_reject_ready on upload_events; drop function if exists aliss25_reject_ready();",
    );
  }
  const retry = await submit(page, id, files("fault"));
  expect(retry.ok()).toBe(true);
  expect((await retry.json()).status).toBe("ready");
  expect(archiveHashes(manifest.studies.fault.studyUid)).toEqual(before);
  expect(
    sql(
      `select count(*) from upload_events where upload_id='${id}' and outcome='ready';`,
    ),
  ).toBe("1");
  console.log(
    "publication-fault-private=true durable-reservations=true legacy-case-denied=true retry-no-duplicate=true no-archive-deletion=true",
  );
});

test("upload boundary rejects invalid mixed oversized duplicate and unauthorized batches; concurrent retries are safe", async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  const anonymous = await page.request.post("/bff/uploads", { data: {} });
  expect([401, 403]).toContain(anonymous.status());
  await login(page, "clinic-user-a", "/create");
  for (const batch of [
    [files("invalid")[0], resolve(fixtures, "invalid.bin")],
    [files("mixed")[0], files("invalid")[0]],
    [files("duplicate")[0], files("duplicate")[0]],
    Array(17).fill(files("limits")[0]),
  ]) {
    const id = await start(page);
    const response = await submit(page, id, batch);
    expect(response.ok()).toBe(false);
    const state = await (await page.request.get(`/bff/uploads/${id}`)).json();
    expect(state.status).not.toBe("ready");
    expect(state.demoStudyId ?? null).toBeNull();
  }
  let id = await start(page);
  expect((await submit(page, id, files("retry"), false)).status()).toBe(403);
  const oversized = new FormData();
  oversized.append(
    "files",
    new Blob([new Uint8Array(12 * 1024 * 1024 + 1)]),
    "large.dcm",
  );
  expect(
    (
      await page.request.post(`/bff/uploads/${id}/files`, {
        headers: await headers(page),
        multipart: oversized,
      })
    ).ok(),
  ).toBe(false);
  const valid = await submit(page, id, files("retry"));
  expect(valid.ok()).toBe(true);
  const ready = await valid.json();
  id = ready.uploadId;
  const changed = await submit(page, id, files("conflict"));
  expect(changed.ok()).toBe(false);
  const another = await start(page);
  const repeated = await submit(page, another, files("retry"));
  expect(repeated.ok()).toBe(true);
  expect((await repeated.json()).demoStudyId).toBe(ready.demoStudyId);
  const jobs = await Promise.all([start(page), start(page)]);
  const concurrent = await Promise.all(
    jobs.map((job) => submit(page, job, files("concurrent"))),
  );
  expect(concurrent.some((r) => r.ok())).toBe(true);
  for (let i = 0; i < concurrent.length; i++) {
    if (!concurrent[i].ok())
      expect([409, 429, 503]).toContain(concurrent[i].status());
    const retried = await submit(page, jobs[i], files("concurrent"));
    expect(retried.ok()).toBe(true);
  }
  const caseResults = await Promise.all(
    [1, 2].map(async () =>
      page.request.post("/bff/cases", {
        headers: await headers(page),
        data: { demoStudyId: ready.demoStudyId },
      }),
    ),
  );
  expect(caseResults.map((r) => r.status()).sort()).toEqual([201, 409]);
  for (const actor of ["clinic-user-b", "clinic-user-a-2", "dispatcher-a"]) {
    const context = await browser.newContext();
    const other = await context.newPage();
    await login(
      other,
      actor,
      actor === "dispatcher-a" ? "/dispatch" : "/create",
    );
    expect([403, 404]).toContain(
      (await other.request.get(`/bff/uploads/${id}`)).status(),
    );
    expect([403, 404]).toContain(
      (await submit(other, id, files("retry"))).status(),
    );
    if (actor === "dispatcher-a")
      expect(
        (
          await other.request.post("/bff/uploads", {
            headers: await headers(other),
            data: {},
          })
        ).status(),
      ).toBe(403);
    else {
      const foreign = await start(other);
      expect((await submit(other, foreign, files("retry"))).ok()).toBe(false);
      if (actor === "clinic-user-b")
        expect(
          (
            await other.request.post("/bff/cases", {
              headers: await headers(other),
              data: { demoStudyId: ready.demoStudyId },
            })
          ).status(),
        ).toBe(404);
    }
    await context.close();
  }
  console.log(
    "whole-batch-rejection=true limits=true csrf=true retry=true duplicate-case-race=true concurrent-upload=true owner-clinic-role-denials=true",
  );
});

test("Chrome drag-and-drop public derivative upload preserves MONOCHROME1 rendering", async ({
  page,
}) => {
  test.skip(
    process.env.ALISS_PUBLIC_RADIOGRAPH_SMOKE !== "1",
    "Explicit approved derivative only",
  );
  test.setTimeout(180000);
  await login(page, "clinic-user-a", "/create");
  await browserUpload(
    page,
    [resolve(root, ".local/public-radiograph/radiograph.dcm")],
    true,
  );
  const caseId = await createFromUi(page);
  await assign(page, caseId);
  let framePath = "";
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.status() === 200 && path.endsWith("/frames/1")) framePath = path;
  });
  const viewer = await openImaging(page, caseId);
  await expect.poll(() => framePath.length).toBeGreaterThan(0);
  const correlation = await viewer
    .locator("canvas")
    .first()
    .evaluate(async (node, path) => {
      const bytes = new Uint8Array(await (await fetch(path)).arrayBuffer());
      let start = -1;
      for (let i = 0; i < Math.min(bytes.length, 4096) - 3; i++)
        if (
          bytes[i] === 13 &&
          bytes[i + 1] === 10 &&
          bytes[i + 2] === 13 &&
          bytes[i + 3] === 10
        ) {
          start = i + 4;
          break;
        }
      if (start < 0) throw new Error("frame-header-missing");
      const raw = new DataView(bytes.buffer, start, 7532800),
        source = node as HTMLCanvasElement,
        copy = document.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(source, 0, 0);
      const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
      const scale = Math.min(copy.width / 1760, copy.height / 2140),
        left = (copy.width - 1760 * scale) / 2,
        top = (copy.height - 2140 * scale) / 2;
      let n = 0,
        sx = 0,
        sy = 0,
        sxx = 0,
        syy = 0,
        sxy = 0;
      for (let row = 200; row < 1940; row += 80)
        for (let col = 180; col < 1580; col += 80) {
          const x = raw.getUint16((row * 1760 + col) * 2, true),
            y =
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
        (n * sxy - sx * sy) /
        Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy))
      );
    }, framePath);
  expect(correlation).toBeLessThan(-0.9);
  console.log(
    "upload-drag-drop=true public-derivative=true monochrome1-inverse-reference=true",
  );
});

// Synthetic-only live security regression. No traces, URLs, cookies, UIDs or credentials are printed.
// Run from repository root after seeding/assigning the first manifest study:
// ALISS_IMAGING_CASE=<opaque case id> node tests/security/imaging-api.mjs
import { chromium } from "../../apps/portal-web/node_modules/playwright/index.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:8080";
const caseId = process.env.ALISS_IMAGING_CASE;
const password = process.env.ALISS_DEMO_PASSWORD;
if (!/^[0-9a-f-]{36}$/i.test(caseId ?? "") || !password) {
  console.error("imaging-api-prerequisite-missing");
  process.exit(1);
}
const manifest = JSON.parse(
  fs.readFileSync(
    new URL("../../fixtures/xray/synthetic/manifest.json", import.meta.url),
    "utf8",
  ),
);
const [study, foreign] = manifest.studies;
const prefix = `/bff/cases/${caseId}`;
const metadata = `${prefix}/dicom-web/studies/${study.study_uid}/metadata`;
const frame = `${prefix}/dicom-web/studies/${study.study_uid}/series/${study.series_uid}/instances/${study.instances[0].instance_uid}/frames/1`;
const lookup = `${prefix}/dicom-web/studies?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=${study.study_uid}`;
const paths = [`${prefix}/images`, metadata, frame, lookup];
let checks = 0;
let phase = "startup";
const browser = await chromium.launch({ channel: "chrome" });
async function session(user) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin);
  if (user) {
    await page.getByRole("button", { name: "Sign in with Keycloak" }).click();
    await page.locator("#username").fill(user);
    await page.locator("#password").fill(password);
    await page.locator("#kc-login").click();
    await page.waitForURL(
      (url) => url.origin === origin && !url.pathname.includes("signin-oidc"),
    );
  }
  return { context, page };
}
async function status(context, path, expected, method = "GET") {
  const response = await context.request.fetch(origin + path, { method });
  assert.equal(response.status(), expected);
  assert.match(response.headers()["cache-control"] ?? "", /no-store/);
  if (expected !== 200) {
    const body = await response.text();
    assert.ok(!body.includes(study.study_uid) && !body.includes(password));
    assert.ok(!body.includes("Npgsql") && !body.includes("orthanc:"));
  }
  checks++;
  return response;
}
try {
  phase = "actor-isolation";
  for (const user of [
    null,
    "clinic-user-a",
    "dispatcher-a",
    "administrator-a",
    "radiologist-a-2",
    "radiologist-b-1",
  ]) {
    const { context } = await session(user);
    try {
      for (const path of paths) await status(context, path, user ? 404 : 401);
      await status(
        context,
        "/bff/demo-studies",
        user === "clinic-user-a" ? 200 : user ? 403 : 401,
      );
    } finally {
      await context.close();
    }
  }
  phase = "cookie-only";
  const bearerContext = await browser.newContext();
  try {
    const grant = await bearerContext.request.post(
      "http://localhost:8080/realms/aliss/protocol/openid-connect/token",
      {
        form: {
          client_id: "aliss-case-api",
          grant_type: "password",
          username: "radiologist-a-1",
          password,
        },
      },
    );
    assert.equal(grant.status(), 200);
    const token = (await grant.json()).access_token;
    assert.equal(typeof token, "string");
    for (const path of paths) {
      const response = await bearerContext.request.get(origin + path, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status(), 401);
      assert.ok(!(await response.text()).includes(token));
      checks++;
    }
  } finally {
    await bearerContext.close();
  }
  phase = "assigned-and-hierarchy";
  const { context } = await session("radiologist-a-1");
  try {
    for (const path of paths) await status(context, path, 200);
    const summary = await (await context.request.get(origin + lookup)).json();
    assert.equal(summary.length, 1);
    assert.equal(summary[0]["0020000D"].Value[0], study.study_uid);
    assert.equal(summary[0]["00201208"].Value[0], study.instance_count);
    assert.equal(summary[0]["00100020"], undefined);
    checks++;
    const denied = [
      metadata.replace(study.study_uid, foreign.study_uid),
      frame.replace(
        study.series_uid + "/instances",
        foreign.series_uid + "/instances",
      ),
      frame.replace(
        study.instances[0].instance_uid,
        foreign.instances[0].instance_uid,
      ),
      frame.replace("/frames/1", "/frames/2"),
      frame.replace("/frames/1", "/frames/01"),
      metadata + "?extra=true",
      `${prefix}/dicom-web/studies`,
      lookup + "&StudyInstanceUID=" + study.study_uid,
      lookup + "&PatientName=x",
      lookup.replace("fuzzymatching=false", "fuzzymatching=true"),
      lookup.replace(
        "StudyInstanceUID=" + study.study_uid,
        "00100020=synthetic",
      ),
      `${prefix}/dicom-web/studies/${study.study_uid}/instances`,
      frame.replace("/frames/1", ""),
      metadata.replace(study.study_uid, "1.2%2F3"),
      metadata.replace(study.study_uid, "1.2%252F3"),
      metadata.replace(caseId, "00000000-0000-0000-0000-000000000099"),
    ];
    for (const path of denied) await status(context, path, 404);
    await status(context, metadata, 405, "POST");
    await status(context, frame, 405, "PUT");
    const assigned = await (
      await context.request.get(origin + "/bff/cases/assigned-to-me")
    ).json();
    const unbound = assigned.items.find((item) => item.caseId !== caseId);
    if (unbound) {
      await status(context, `/bff/cases/${unbound.caseId}/images`, 404);
      await status(context, metadata.replace(caseId, unbound.caseId), 404);
    }
  } finally {
    await context.close();
  }
  phase = "catalog-validation";
  const clinic = await session("clinic-user-a");
  try {
    const mutate = async (data) =>
      clinic.page.evaluate(async (body) => {
        const current = await fetch("/auth/session").then((r) => r.json());
        const response = await fetch("/bff/cases", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-TOKEN": current.antiforgeryToken,
          },
          body: JSON.stringify(body),
        });
        return response.status;
      }, data);
    for (const [body, expected] of [
      [{ demoStudyId: foreign.catalog_id }, 404],
      [{ demoStudyId: "18000000-0000-0000-0000-000000000099" }, 404],
      [{ demoStudyId: "invalid" }, 400],
      [{ demoStudyId: study.catalog_id, studyUid: study.study_uid }, 400],
    ]) {
      assert.equal(await mutate(body), expected);
      checks++;
    }
    const duplicate = await Promise.all(
      Array.from({ length: 4 }, () =>
        mutate({ demoStudyId: study.catalog_id }),
      ),
    );
    assert.deepEqual(duplicate, [409, 409, 409, 409]);
    checks += 4;
    const catalog = await (
      await clinic.context.request.get(origin + "/bff/demo-studies")
    ).json();
    assert.ok(
      catalog.items.every(
        (item) =>
          item.demoStudyId !== study.catalog_id &&
          item.demoStudyId !== foreign.catalog_id,
      ),
    );
    checks++;
  } finally {
    await clinic.context.close();
  }
  console.log(
    `imaging-api-pass checks=${checks} actor-isolation=true hierarchy=true exact-query=true catalog-validation=true duplicate-conflict=true`,
  );
} catch {
  console.error(`imaging-api-fail phase=${phase} completed-checks=${checks}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}

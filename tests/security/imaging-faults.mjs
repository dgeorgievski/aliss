// Exclusive local fault window only. Temporarily changes/restores ready/membership
// and stops/starts Orthanc; never removes archive data or volumes.
import { chromium } from "../../apps/portal-web/node_modules/playwright/index.mjs";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:8080";
const caseId = process.env.ALISS_IMAGING_CASE;
const password = process.env.ALISS_DEMO_PASSWORD;
if (
  process.argv[2] !== "--exclusive-fault-window" ||
  !/^[0-9a-f-]{36}$/i.test(caseId ?? "") ||
  !password
) {
  console.error("imaging-fault-prerequisite-missing");
  process.exit(1);
}
const study = JSON.parse(
  fs.readFileSync(
    new URL("../../fixtures/xray/synthetic/manifest.json", import.meta.url),
    "utf8",
  ),
).studies[0];
assert.match(study.catalog_id, /^[0-9a-f-]{36}$/i);
for (const uid of [
  study.study_uid,
  study.series_uid,
  study.instances[0].instance_uid,
])
  assert.match(uid, /^[0-9.]+$/);
function compose(args) {
  return execFileSync("./scripts/compose-local.sh", args, {
    encoding: "utf8",
    timeout: 30000,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}
function sql(query) {
  return compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "aliss_app",
    "-d",
    "aliss",
    "-At",
    "--set",
    "ON_ERROR_STOP=1",
    "-c",
    query,
  ]);
}
const metadata = `/bff/cases/${caseId}/dicom-web/studies/${study.study_uid}/metadata`;
const frame = `/bff/cases/${caseId}/dicom-web/studies/${study.study_uid}/series/${study.series_uid}/instances/${study.instances[0].instance_uid}/frames/1`;
const lookup = `/bff/cases/${caseId}/dicom-web/studies?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=${study.study_uid}`;
const browser = await chromium.launch({ channel: "chrome" });
const contexts = [];
let phase = "login";
let restoreReady = false,
  restoreMember = false,
  restoreArchive = false;
async function get(context, path, expected) {
  const response = await context.request.get(origin + path);
  assert.equal(response.status(), expected);
  return response;
}
try {
  for (const user of ["radiologist-a-1", "radiologist-a-2"]) {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in with Keycloak" }).click();
    await page.locator("#username").fill(user);
    await page.locator("#password").fill(password);
    await page.locator("#kc-login").click();
    await page.waitForURL(
      (url) => url.origin === origin && !url.pathname.includes("signin-oidc"),
    );
  }
  await get(contexts[0], metadata, 200);
  phase = "stale-ready";
  assert.equal(
    sql(
      `select ready from demo_studies where catalog_id='${study.catalog_id}'`,
    ),
    "t",
  );
  restoreReady = true;
  sql(
    `update demo_studies set ready=false where catalog_id='${study.catalog_id}'`,
  );
  for (const path of [metadata, frame, lookup])
    await get(contexts[0], path, 404);
  sql(
    `update demo_studies set ready=true where catalog_id='${study.catalog_id}'`,
  );
  restoreReady = false;
  await get(contexts[0], metadata, 200);
  console.log("imaging-fault-pass phase=stale-ready recovery=200");
  phase = "missing-membership";
  const instance = study.instances[0].instance_uid;
  assert.equal(
    sql(
      `select count(*) from demo_instances where catalog_id='${study.catalog_id}' and series_uid='${study.series_uid}' and instance_uid='${instance}'`,
    ),
    "1",
  );
  restoreMember = true;
  sql(
    `update demo_instances set instance_uid='${instance}.999' where catalog_id='${study.catalog_id}' and series_uid='${study.series_uid}' and instance_uid='${instance}'`,
  );
  await get(contexts[0], frame, 404);
  await get(contexts[0], metadata, 502);
  await get(contexts[0], lookup, 502);
  sql(
    `update demo_instances set instance_uid='${instance}' where catalog_id='${study.catalog_id}' and series_uid='${study.series_uid}' and instance_uid='${instance}.999'`,
  );
  restoreMember = false;
  await get(contexts[0], metadata, 200);
  await get(contexts[0], frame, 200);
  console.log("imaging-fault-pass phase=missing-membership recovery=200");
  phase = "archive-unavailable";
  restoreArchive = true;
  compose(["stop", "-t", "5", "orthanc"]);
  for (const path of [metadata, frame]) {
    const response = await get(contexts[0], path, 503);
    const body = await response.text();
    assert.ok(
      !body.includes(study.study_uid) &&
        !body.includes("orthanc:") &&
        !body.includes("Npgsql"),
    );
    await get(contexts[1], path, 404);
  }
  compose(["start", "orthanc"]);
  restoreArchive = false;
  let recovered = false;
  for (let i = 0; i < 20; i++) {
    const response = await contexts[0].request.get(origin + metadata);
    if (response.status() === 200) {
      recovered = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(recovered);
  console.log(
    "imaging-fault-pass phase=archive-unavailable allowed=503 denied=404 recovery=200",
  );
} catch {
  console.error("imaging-fault-fail phase=" + phase);
  process.exitCode = 1;
} finally {
  try {
    if (restoreReady)
      sql(
        `update demo_studies set ready=true where catalog_id='${study.catalog_id}'`,
      );
    if (restoreMember)
      sql(
        `update demo_instances set instance_uid='${study.instances[0].instance_uid}' where catalog_id='${study.catalog_id}' and series_uid='${study.series_uid}' and instance_uid='${study.instances[0].instance_uid}.999'`,
      );
    if (restoreArchive) compose(["start", "orthanc"]);
  } catch {
    console.error("imaging-fault-RESTORE-FAILED");
    process.exitCode = 1;
  }
  for (const context of contexts) await context.close();
  await browser.close();
}

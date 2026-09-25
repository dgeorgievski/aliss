// Quiet-window observation: container rx_packets reads do not contact Orthanc HTTP.
// Requires ALISS_IMAGING_CASE, local demo password, seeded/assigned first fixture.
import { chromium } from "../../apps/portal-web/node_modules/playwright/index.mjs";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:8080";
const caseId = process.env.ALISS_IMAGING_CASE;
const password = process.env.ALISS_DEMO_PASSWORD;
if (!/^[0-9a-f-]{36}$/i.test(caseId ?? "") || !password) {
  console.error("imaging-upstream-prerequisite-missing");
  process.exit(1);
}
const [study, foreign] = JSON.parse(
  fs.readFileSync(
    new URL("../../fixtures/xray/synthetic/manifest.json", import.meta.url),
    "utf8",
  ),
).studies;
const prefix = `/bff/cases/${caseId}/dicom-web`;
const metadata = `${prefix}/studies/${study.study_uid}/metadata`;
const frame = `${prefix}/studies/${study.study_uid}/series/${study.series_uid}/instances/${study.instances[0].instance_uid}/frames/1`;
const lookup = `${prefix}/studies?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID=${study.study_uid}`;
function packets() {
  const value = execFileSync(
    "./scripts/compose-local.sh",
    [
      "exec",
      "-T",
      "orthanc",
      "cat",
      "/sys/class/net/eth0/statistics/rx_packets",
    ],
    { encoding: "utf8", timeout: 10000 },
  ).trim();
  assert.match(value, /^[0-9]+$/);
  return Number(value);
}
const browser = await chromium.launch({ channel: "chrome" });
const contexts = [];
let phase = "login";
try {
  for (const user of [
    null,
    "dispatcher-a",
    "radiologist-a-2",
    "radiologist-b-1",
    "radiologist-a-1",
  ]) {
    const context = await browser.newContext();
    contexts.push(context);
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
  }
  phase = "denied-observation";
  const before = packets();
  let requests = 0;
  for (let i = 0; i < 4; i++)
    for (const path of [metadata, frame, lookup]) {
      const response = await contexts[i].request.get(origin + path);
      assert.equal(response.status(), i === 0 ? 401 : 404);
      requests++;
    }
  for (const path of [
    metadata.replace(study.study_uid, foreign.study_uid),
    frame.replace(
      study.series_uid + "/instances",
      foreign.series_uid + "/instances",
    ),
    frame.replace(
      study.instances[0].instance_uid,
      foreign.instances[0].instance_uid,
    ),
    lookup + "&StudyInstanceUID=" + study.study_uid,
    lookup + "&PatientName=x",
  ]) {
    const response = await contexts[4].request.get(origin + path);
    assert.equal(response.status(), 404);
    requests++;
  }
  const after = packets();
  console.log(
    JSON.stringify({
      operation: "denied-no-upstream",
      requests,
      receivePacketDelta: after - before,
    }),
  );
  assert.equal(after, before, "quiet-window-not-observed");
  phase = "positive-control";
  assert.equal(
    (await contexts[4].request.get(origin + metadata)).status(),
    200,
  );
  assert.equal((await contexts[4].request.get(origin + frame)).status(), 200);
  const positive = packets();
  console.log(
    JSON.stringify({
      operation: "authorized-upstream-control",
      requests: 2,
      receivePacketDelta: positive - after,
    }),
  );
  assert.ok(positive > after);
  console.log("imaging-upstream-boundary-pass");
} catch {
  console.error("imaging-upstream-boundary-fail phase=" + phase);
  process.exitCode = 1;
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
}

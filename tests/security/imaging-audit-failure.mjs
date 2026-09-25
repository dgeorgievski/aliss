// Controlled seven-second audit lock: run only in an exclusive local verification window.
// Transaction auto-rolls back; no data is changed. Uses scripts/compose-local.sh and local demo credentials.
import { chromium } from "../../apps/portal-web/node_modules/playwright/index.mjs";
import fs from "node:fs";
import { spawn } from "node:child_process";
const origin = "http://127.0.0.1:8080";
const study = JSON.parse(
  fs.readFileSync(
    new URL("../../fixtures/xray/synthetic/manifest.json", import.meta.url),
    "utf8",
  ),
).studies[0];
const id = process.env.ALISS_IMAGING_CASE;
if (!id) throw new Error("case-required");
const prefix = `/bff/cases/${id}`;
const paths = [
  `${prefix}/images`,
  `${prefix}/dicom-web/studies/${study.study_uid}/metadata`,
  `${prefix}/dicom-web/studies/${study.study_uid}/series/${study.series_uid}/instances/${study.instances[0].instance_uid}/frames/1`,
];
const browser = await chromium.launch({ channel: "chrome" });
let failure = false;
try {
  for (const user of ["radiologist-a-1"]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(origin);
    if (user) {
      await page.getByRole("button", { name: "Sign in with Keycloak" }).click();
      await page.locator("#username").fill(user);
      await page.locator("#password").fill(process.env.ALISS_DEMO_PASSWORD);
      await page.locator("#kc-login").click();
      await page.waitForURL(
        (url) => url.origin === origin && !url.pathname.includes("signin-oidc"),
      );
    }
    const holder = spawn("./scripts/compose-local.sh", [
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
    ]);
    holder.stdin.end(
      "begin;\nset local statement_timeout='10s';\nlock table image_access_decisions in access exclusive mode;\nselect 'audit-lock-held';\nselect pg_sleep(7);\nrollback;\n",
    );
    let output = "";
    const exited = new Promise((resolve) => holder.on("exit", resolve));
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("lock-timeout")), 5000);
      holder.stdout.on("data", (chunk) => {
        output += chunk;
        if (output.includes("audit-lock-held")) {
          clearTimeout(timeout);
          resolve();
        }
      });
      holder.on("error", () => {
        clearTimeout(timeout);
        reject(new Error("lock-failed"));
      });
    });
    try {
      const results = await Promise.all([
        context.request.get(origin + paths[1]),
        context.request.get(
          origin + paths[1].replace(study.study_uid, "1.2.3"),
        ),
      ]);
      const statuses = results.map((r) => r.status());
      const safe = (await Promise.all(results.map((r) => r.text()))).every(
        (body) => !body.includes(study.study_uid) && !body.includes("Npgsql"),
      );
      console.log(
        JSON.stringify({
          operation: "audit-unavailable",
          allowStatus: statuses[0],
          denyStatus: statuses[1],
          safeErrors: safe,
        }),
      );
      if (statuses[0] !== 503 || statuses[1] !== 404 || !safe) failure = true;
    } finally {
      await exited;
    }
    const recovered = await context.request.get(origin + paths[1]);
    console.log(
      JSON.stringify({
        operation: "audit-recovered",
        status: recovered.status(),
      }),
    );
    if (recovered.status() !== 200) failure = true;
    await context.close();
  }
} catch {
  console.log("probe-error-sanitized");
  failure = true;
} finally {
  await browser.close();
}
process.exitCode = failure ? 1 : 0;

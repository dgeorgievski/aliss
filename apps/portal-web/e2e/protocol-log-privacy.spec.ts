import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { login, portalOrigin } from "./auth-helpers";

test("successful protocol and synthetic values are absent from nonempty logs", async ({
  page,
  context,
}) => {
  const scanner = process.env.ALISS_PROTOCOL_LOG_SCANNER;
  const password = process.env.ALISS_DEMO_PASSWORD;
  if (!scanner || !password)
    throw new Error(
      "Local privacy scanner and synthetic identity configuration are required",
    );
  const canaries = new Set<string>([password]);
  const groups = new Map<string, Set<string>>([
    ["password", new Set([password])],
  ]);
  const capture = (kind: string, value: string) => {
    canaries.add(value);
    if (!groups.has(kind)) groups.set(kind, new Set());
    groups.get(kind)!.add(value);
  };
  const snapshots: Promise<void>[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    for (const key of ["code", "state", "nonce", "code_challenge"]) {
      const value = url.searchParams.get(key);
      if (value && value.length >= 20) capture(key, value);
    }
    snapshots.push(
      context.cookies().then((cookies) => {
        for (const cookie of cookies)
          if (cookie.name.startsWith("aliss.") && cookie.value.length >= 20)
            capture("cookie", cookie.value);
      }),
    );
  });
  await login(page, "clinic-user-a", "/create");
  const uid = `2.25.13.${Date.now()}.${Math.floor(Math.random() * 1_000_000)}`;
  capture("study", uid);
  await page.getByLabel("Synthetic Study UID").fill(uid);
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Case created." }),
  ).toBeVisible();
  await Promise.all(snapshots);
  expect(canaries.size >= 7).toBe(true);
  scanCanaries(scanner, canaries, groups);
});

function scanCanaries(
  scanner: string,
  canaries: Set<string>,
  groups: Map<string, Set<string>>,
) {
  // Exact values travel only through stdin and process memory. Never use argv,
  // temporary canary files, assertion dumps, or retained authenticated artifacts.
  try {
    execFileSync(scanner, [], {
      input: JSON.stringify([...canaries]),
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 60_000,
    });
  } catch (error) {
    const output =
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      Buffer.isBuffer(error.stdout)
        ? error.stdout.toString()
        : "";
    const source = output.match(
      /^browser-protocol-log-check-failed source=(service|test)$/m,
    )?.[1];
    console.log(
      `privacy evidence: scan-failure-source=${source ?? "scanner-execution-or-input"}`,
    );
    if (source)
      for (const [category, values] of groups) {
        try {
          execFileSync(scanner, [], {
            input: JSON.stringify([...values]),
            stdio: ["pipe", "pipe", "pipe"],
            timeout: 30_000,
          });
        } catch {
          console.log(`privacy evidence: failing-canary-category=${category}`);
        }
      }
    throw new Error(
      "Successful-protocol exact-canary scan failed (sensitive diagnostics suppressed)",
    );
  }
}

test("failed interactive IdP login does not disclose supplied credentials", async ({
  page,
  context,
}) => {
  const scanner = process.env.ALISS_PROTOCOL_LOG_SCANNER;
  if (!scanner)
    throw new Error("Local privacy scanner configuration is required");
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const username = `synthetic-invalid-user-${suffix}`;
  const password = `synthetic-invalid-password-${suffix}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Keycloak" }).click();
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await expect(
    page.getByText("Invalid username or password.", { exact: true }),
  ).toBeVisible();
  const session = await context.request.get(`${portalOrigin}/auth/session`);
  expect((await session.json()).authenticated === false).toBe(true);
  scanCanaries(
    scanner,
    new Set([username, password]),
    new Map([
      ["username", new Set([username])],
      ["wrong_password", new Set([password])],
    ]),
  );
});

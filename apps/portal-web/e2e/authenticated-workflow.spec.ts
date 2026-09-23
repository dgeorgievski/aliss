import { expect, test } from "@playwright/test";
import {
  assertCookieBoundaries,
  createLegacyCase,
  login,
  logout,
  observeCookieTraffic,
  revealCase,
} from "./auth-helpers";

test("authenticated workflow preserves role, tenant, and cookie boundaries", async ({
  page,
  context,
}, testInfo) => {
  if (!process.env.ALISS_DEMO_PASSWORD)
    throw new Error("Local synthetic identity password is required");
  const traffic = observeCookieTraffic(page);
  const suffix = `${Date.now()}${testInfo.workerIndex}`;
  const studyUid = `2.25.13.${suffix}`;

  await login(page, "clinic-user-a", "/create");
  // Assignment/isolation setup uses the retained engineering API contract.
  // The actual selector/seed association is exercised in imaging.spec.ts.
  const invalid = await createLegacyCase(page, "invalid-synthetic-uid");
  expect(invalid.status).toBe(400);
  expect(invalid.body.code).toBe("invalid-study-uid");
  const created = await createLegacyCase(page, studyUid);
  expect(created.status).toBe(201);
  const caseId = created.body.caseId as string;
  expect(caseId).toMatch(/^[0-9a-f-]{36}$/i);
  await assertCookieBoundaries(context, traffic);
  const duplicate = await createLegacyCase(page, studyUid);
  expect(duplicate.status).toBe(409);
  expect(duplicate.body.code).toBe("duplicate-case");
  await logout(page);

  await login(page, "dispatcher-a", "/dispatch");
  const caseRow = await revealCase(page, caseId!, "dispatch");
  await expect(caseRow).toBeVisible();
  await caseRow
    .getByLabel("Eligible radiologist")
    .selectOption({ label: "Synthetic Radiologist A1" });
  await caseRow.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByRole("status")).toHaveText("Case assigned.");
  const staleAssignment = await page.evaluate(async (id) => {
    const session = await fetch("/auth/session").then((response) =>
      response.json(),
    );
    const response = await fetch(`/bff/cases/${id}/assignment`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": session.antiforgeryToken,
        "If-Match": '"1"',
      },
      body: JSON.stringify({
        radiologistSubjectId: "10000000-0000-0000-0000-000000000001",
      }),
    });
    return response.status;
  }, caseId!);
  expect(staleAssignment).toBe(409);
  await logout(page);

  await login(page, "administrator-a", "/no-workflow");
  await expect(
    page.getByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  const administratorAttempt = await page.evaluate(async (id) => {
    const session = await fetch("/auth/session", { cache: "no-store" }).then(
      (response) => response.json(),
    );
    const response = await fetch(
      `/bff/cases/${encodeURIComponent(id)}/assignment`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-TOKEN": session.antiforgeryToken,
          "If-Match": '"1"',
        },
        body: JSON.stringify({
          radiologistSubjectId: "10000000-0000-0000-0000-000000000001",
        }),
      },
    );
    return { status: response.status, body: await response.json() };
  }, caseId!);
  expect(administratorAttempt.status).toBe(403);
  expect(administratorAttempt.body.code).toBe("forbidden");
  await logout(page);

  await login(page, "radiologist-a-1", "/assigned");
  await (await revealCase(page, caseId!, "assigned")).click();
  await expect(
    page.getByRole("heading", { name: "Case detail" }),
  ).toBeVisible();
  await expect(page.getByText(caseId!, { exact: true })).toBeVisible();
  await expect(page.getByText("Assigned", { exact: true })).toBeVisible();
  await expect(page.getByText("2", { exact: true })).toBeVisible();
  await logout(page);

  await login(page, "radiologist-a-2", "/assigned");
  await page.goto(`/cases/${caseId}`);
  await expect(page.getByRole("status")).toHaveText(
    "This case is unavailable or you do not have access.",
  );
  await logout(page);

  await login(page, "dispatcher-b", "/dispatch");
  await expect(page.getByText("Loading awaiting cases…")).toHaveCount(0);
  await expect(page.getByText(caseId!, { exact: false })).toHaveCount(0);
  await assertCookieBoundaries(context, traffic);
});

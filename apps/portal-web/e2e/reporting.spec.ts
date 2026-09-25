import { expect, test } from "@playwright/test";
import { login, logout } from "./auth-helpers";

// Fresh Assigned synthetic case in a dedicated environment; no imaging rerun.
test("assigned author saves, reopens, finalizes and clinic prints fictional report", async ({
  browser,
  page,
}) => {
  test.setTimeout(120000);
  const caseId = process.env.ALISS_REPORT_CASE_ID;
  test.skip(!caseId, "Requires a fresh assigned synthetic report case");
  await login(page, "radiologist-a-1", "/assigned");
  await page.goto(`/cases/${caseId}`);
  await page.getByRole("link", { name: "Open report" }).click();
  await page
    .getByLabel("Findings", { exact: true })
    .fill("FICTIONAL DEMO: synthetic findings only.");
  await page
    .getByLabel("Impression", { exact: true })
    .fill("FICTIONAL DEMO: no clinical interpretation.");
  await expect(page.getByRole("status")).toHaveText("Unsaved changes");
  await page.route(`**/bff/cases/${caseId}/report`, async (route) => {
    if (route.request().method() === "PUT")
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "persistence-unavailable" }),
      });
    else await route.continue();
  });
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your edits remain here");
  await expect(page.getByLabel("Findings", { exact: true })).toHaveValue(
    "FICTIONAL DEMO: synthetic findings only.",
  );
  await page.unroute(`**/bff/cases/${caseId}/report`);
  const backDialog = page.waitForEvent("dialog");
  const back = page.goBack();
  await (await backDialog).dismiss();
  await back;
  await expect(page.getByLabel("Findings", { exact: true })).toHaveValue(
    "FICTIONAL DEMO: synthetic findings only.",
  );
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(page.getByLabel("Findings", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByLabel("Findings", { exact: true })).toHaveValue(
    "FICTIONAL DEMO: synthetic findings only.",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Saved draft");
  await page.getByRole("link", { name: "Back to case" }).click();
  await page.getByRole("link", { name: "Open report" }).click();
  await expect(page.getByLabel("Findings", { exact: true })).toHaveValue(
    "FICTIONAL DEMO: synthetic findings only.",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Finalize report", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Finalized report" }),
  ).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  const clinicContext = await browser.newContext();
  const clinic = await clinicContext.newPage();
  try {
    await login(clinic, "clinic-user-a", "/create");
    await clinic
      .getByRole("link", { name: "Clinic cases", exact: true })
      .click();
    await clinic
      .locator("li")
      .filter({ hasText: caseId })
      .getByRole("link", { name: "Open finalized report" })
      .click();
    await expect(
      clinic.getByRole("heading", { name: "Finalized report" }),
    ).toBeVisible();
    await expect(
      clinic.getByText("FICTIONAL DEMO: synthetic findings only.", {
        exact: true,
      }),
    ).toBeVisible();
    await clinic.emulateMedia({ media: "print" });
    await expect(clinic.locator("header")).toBeHidden();
    await expect(
      clinic.getByText("DEMO — Fictional report. Not for diagnostic use.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(clinic.getByText("Revision", { exact: true })).toBeVisible();
    await clinic.emulateMedia({ media: "screen" });
    await clinic.evaluate(() => {
      window.print = () => {
        document.body.dataset.printInvoked = "true";
      };
    });
    await clinic.getByRole("button", { name: "Print / Save as PDF" }).click();
    await expect(clinic.locator("body")).toHaveAttribute(
      "data-print-invoked",
      "true",
    );
    await logout(clinic);
    await expect(
      clinic.getByText("FICTIONAL DEMO: synthetic findings only.", {
        exact: true,
      }),
    ).toHaveCount(0);
    await clinic.goto(`/cases/${caseId}/report`);
    await expect(
      clinic.getByRole("button", { name: "Sign in with Keycloak" }),
    ).toBeVisible();
  } finally {
    await clinicContext.close();
  }
});

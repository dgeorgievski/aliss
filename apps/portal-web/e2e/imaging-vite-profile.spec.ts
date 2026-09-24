import { expect, test } from "@playwright/test";

test("Vite case detail guides users to Compose instead of exposing an unsupported viewer link", async ({
  page,
}) => {
  test.skip(
    process.env.ALISS_PORTAL_ORIGIN !== "http://127.0.0.1:5173",
    "Focused Vite profile check",
  );
  // Isolate this build-profile UI check: no active API origin or real session changes.
  await page.route("**/auth/session", (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        role: "radiologist",
        sessionEpoch: "profile-test",
        antiforgeryToken: "synthetic-profile-token",
        expiresInSeconds: 900,
        landingRoute: "/assigned",
      },
    }),
  );
  await page.route("**/bff/cases/profile-case", (route) =>
    route.fulfill({
      json: { caseId: "profile-case", state: "Assigned", version: 2 },
    }),
  );
  await page.goto("/cases/profile-case");
  await expect(page.getByText("profile-case", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open images" })).toHaveCount(0);
  await expect(
    page.getByText(/Image viewing is available in the default Compose portal/),
  ).toBeVisible();
});

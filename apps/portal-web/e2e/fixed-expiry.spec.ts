import { expect, test } from "@playwright/test";
import {
  installWorkflowCatalog,
  selectWorkflowStudy,
  login,
} from "./auth-helpers";

// Separate command, three workers: real wall-clock lifetime, no fake clock,
// cookie deletion, TTL override, or stack restart during this measurement.
test("fixed fifteen-minute session expires despite continued activity", async ({
  page,
}) => {
  test.setTimeout(960_000); // The acceptance criterion itself requires 900 seconds.
  const beforeLogin = Date.now();
  await installWorkflowCatalog(page);
  await login(page, "clinic-user-a", "/create");
  const authenticatedAt = Date.now();
  await selectWorkflowStudy(page);
  let lastAuthenticated = authenticatedAt;
  let expiredAt = 0;
  while (Date.now() - authenticatedAt < 925_000) {
    const authenticated = await page.evaluate(async () => {
      const response = await fetch("/auth/session", { cache: "no-store" });
      return (await response.json()).authenticated === true;
    });
    if (!authenticated) {
      expiredAt = Date.now();
      break;
    }
    lastAuthenticated = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  expect(expiredAt > 0).toBe(true);
  expect(lastAuthenticated - beforeLogin >= 880_000).toBe(true);
  expect(expiredAt - authenticatedAt <= 925_000).toBe(true);
  // Idle expiry now removes the form before another click is possible.
  const deniedStatus = await page.evaluate(
    async () =>
      (
        await fetch("/bff/cases", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studyUid: "2.25.13.900" }),
        })
      ).status,
  );
  expect(deniedStatus).toBe(401);
  await expect(
    page.getByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await expect(page.getByLabel("Demo study")).toHaveCount(0);
  console.log(
    "fixed-expiry evidence: active-near-900s=true expired-within-bound=true mutation401=true prior-form-cleared=true",
  );
});

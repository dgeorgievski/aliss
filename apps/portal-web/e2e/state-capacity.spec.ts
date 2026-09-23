import { expect, request, test } from "@playwright/test";
import { login, portalOrigin } from "./auth-helpers";
import { hook } from "./lifecycle-hook";

// Disruptive: run serially in the coordinated infrastructure window only.
test("64 shared state slots reject challenge before cookies and revoke full-capacity logout", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  hook("restart-api");
  try {
    await login(page, "clinic-user-a", "/create");
    for (let index = 0; index < 64; index++) {
      // Distinct jars avoid an artificial oversized Cookie header and exercise
      // the server's global bound rather than any one browser's cookie limit.
      const jar = await request.newContext();
      try {
        const session = await jar.get(`${portalOrigin}/auth/session`);
        const response = await jar.post(`${portalOrigin}/auth/login`, {
          headers: { Origin: portalOrigin },
          form: {
            __RequestVerificationToken: (await session.json()).antiforgeryToken,
            returnUrl: "/",
          },
          maxRedirects: 0,
        });
        expect(response.status()).toBe(302);
        expect(
          /^[A-Za-z0-9_-]{43}$/.test(
            new URL(response.headers().location).searchParams.get("state") ??
              "",
          ),
        ).toBe(true);
      } finally {
        await jar.dispose();
      }
    }
    const session = await context.request.get(`${portalOrigin}/auth/session`);
    const token = (await session.json()).antiforgeryToken;
    for (const action of ["login", "logout"]) {
      const response = await context.request.post(
        `${portalOrigin}/auth/${action}`,
        {
          headers: { Origin: portalOrigin },
          form: { __RequestVerificationToken: token, returnUrl: "/" },
          maxRedirects: 0,
        },
      );
      expect(response.status()).toBe(503);
      expect((await response.json()).code === "auth-capacity").toBe(true);
      expect(response.headers()["retry-after"]).toBe("60");
      expect(
        /aliss\.oidc\.(corr|nonce)/.test(
          response.headers()["set-cookie"] ?? "",
        ),
      ).toBe(false);
    }
    const revoked = await context.request.get(`${portalOrigin}/auth/session`);
    expect((await revoked.json()).authenticated === false).toBe(true);
  } finally {
    hook("restart-api");
  }
});

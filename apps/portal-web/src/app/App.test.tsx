import { render, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";

const session = {
  authenticated: false,
  role: "",
  sessionEpoch: "",
  antiforgeryToken: "request-token",
  landingRoute: "/",
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(session), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
});

afterEach(() => vi.unstubAllGlobals());

test("anonymous portal offers Keycloak sign in without a password field", async () => {
  const view = render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  await waitFor(async () =>
    expect(await axe(view.container)).toHaveNoViolations(),
  );
});

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

test("expired mutation removes the previous user's form and reboots anonymous CSRF", async () => {
  let expired = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/bff/cases") {
        expired = true;
        return new Response(JSON.stringify({ code: "session-expired" }), {
          status: 401,
        });
      }
      return new Response(
        JSON.stringify(
          expired
            ? session
            : {
                authenticated: true,
                role: "clinic-user",
                sessionEpoch: "synthetic-epoch",
                antiforgeryToken: "synthetic-token",
                landingRoute: "/create",
              },
        ),
        { status: 200 },
      );
    }),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  const input = await screen.findByLabelText("Synthetic Study UID");
  fireEvent.change(input, { target: { value: "2.25.13.900" } });
  fireEvent.click(screen.getByRole("button", { name: "Create case" }));
  expect(
    await screen.findByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  expect(
    screen.queryByLabelText("Synthetic Study UID"),
  ).not.toBeInTheDocument();
});

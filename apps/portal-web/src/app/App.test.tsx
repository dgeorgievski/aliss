import {
  act,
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

test("payload-free cross-tab hint masks and revalidates against the server", async () => {
  let listener: ((event: { data: string }) => void) | null = null;
  const sent: string[] = [];
  let switched = false;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      set onmessage(value: (event: { data: string }) => void) {
        listener = value;
      }
      postMessage(value: string) {
        sent.push(value);
      }
      close() {
        listener = null;
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            authenticated: true,
            role: switched ? "administrator" : "clinic-user",
            sessionEpoch: switched
              ? "new-synthetic-epoch"
              : "old-synthetic-epoch",
            antiforgeryToken: "synthetic-token",
            landingRoute: switched ? "/no-workflow" : "/create",
          }),
          { status: 200 },
        ),
    ),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("Synthetic Study UID"), {
    target: { value: "2.25.13.901" },
  });
  switched = true;
  await act(async () => {
    listener?.({ data: "session-changed" });
  });
  expect(
    await screen.findByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  expect(
    screen.queryByLabelText("Synthetic Study UID"),
  ).not.toBeInTheDocument();
  expect(sent).toEqual(["session-changed", "session-changed"]);
});

test.each([
  ["dispatcher", "/dispatch", "/bff/cases"],
  ["radiologist", "/assigned", "/bff/cases/assigned-to-me"],
])(
  "%s can load a later cursor page without losing earlier cases",
  async (role, landingRoute, endpoint) => {
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) => {
        requests.push(path);
        const body =
          path === "/auth/session"
            ? {
                authenticated: true,
                role,
                landingRoute,
                sessionEpoch: "synthetic-page-session",
                antiforgeryToken: "synthetic-token",
              }
            : path.startsWith("/bff/assignment-targets")
              ? { items: [], nextCursor: null }
              : path.includes("cursor=")
                ? {
                    items: [
                      { caseId: "later-case", state: "Assigned", version: 2 },
                    ],
                    nextCursor: null,
                  }
                : {
                    items: [
                      { caseId: "first-case", state: "Assigned", version: 2 },
                    ],
                    nextCursor: "opaque+cursor",
                  };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    render(
      <MemoryRouter initialEntries={[landingRoute]}>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Load more cases" }),
    );
    expect(await screen.findByText(/later-case/)).toBeVisible();
    expect(screen.getByText(/first-case/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Load more cases" }),
    ).not.toBeInTheDocument();
    expect(requests).toContain(`${endpoint}?limit=25&cursor=opaque%2Bcursor`);
  },
);

test("overlapping lifecycle refreshes serialize antiforgery cookie bootstrap", async () => {
  let release!: (response: Response) => void;
  let calls = 0;
  const first = new Promise<Response>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls++;
      return calls === 1
        ? first
        : new Response(
            JSON.stringify({
              ...session,
              antiforgeryToken: "latest-cookie-bound-token",
            }),
            { status: 200 },
          );
    }),
  );
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  // A second bootstrap must not race the first response's Set-Cookie header.
  expect(calls).toBe(1);
  await act(async () => {
    release(new Response(JSON.stringify(session), { status: 200 }));
  });
  const signIn = await screen.findByRole("button", {
    name: "Sign in with Keycloak",
  });
  expect(calls).toBe(2);
  expect(
    signIn
      .closest("form")
      ?.querySelector<HTMLInputElement>(
        "input[name='__RequestVerificationToken']",
      )?.value,
  ).toBe("latest-cookie-bound-token");
});

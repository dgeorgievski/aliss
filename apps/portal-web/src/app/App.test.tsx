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
  vi.unstubAllEnvs();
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
      if (path === "/bff/demo-studies")
        return new Response(
          JSON.stringify({
            items: [{ demoStudyId: "demo-one", label: "Synthetic DX" }],
          }),
        );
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
                expiresInSeconds: 300,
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
  const input = await screen.findByLabelText("Demo study");
  await screen.findByRole("option", { name: "Synthetic DX" });
  fireEvent.change(input, { target: { value: "demo-one" } });
  fireEvent.click(screen.getByRole("button", { name: "Create case" }));
  expect(
    await screen.findByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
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
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/bff/demo-studies"
              ? { items: [{ demoStudyId: "demo-one", label: "Synthetic DX" }] }
              : {
                  authenticated: true,
                  expiresInSeconds: 300,
                  role: switched ? "administrator" : "clinic-user",
                  sessionEpoch: switched
                    ? "new-synthetic-epoch"
                    : "old-synthetic-epoch",
                  antiforgeryToken: "synthetic-token",
                  landingRoute: switched ? "/no-workflow" : "/create",
                },
          ),
          { status: 200 },
        ),
    ),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("Demo study"), {
    target: { value: "demo-one" },
  });
  switched = true;
  await act(async () => {
    listener?.({ data: "session-changed" });
  });
  expect(
    await screen.findByRole("heading", { name: "No case workflow" }),
  ).toBeVisible();
  expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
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
                expiresInSeconds: 300,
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

const clinicSession = {
  authenticated: true,
  role: "clinic-user",
  sessionEpoch: "catalog-epoch",
  expiresInSeconds: 300,
  antiforgeryToken: "synthetic-token",
  landingRoute: "/create",
};
const catalog = {
  items: [{ demoStudyId: "opaque-demo", label: "Synthetic DX" }],
};

test("study selection posts only the opaque catalog ID and removes the used option", async () => {
  const fetcher = vi.fn(
    async (path: string) =>
      new Response(
        JSON.stringify(
          path === "/auth/session"
            ? clinicSession
            : path === "/bff/demo-studies"
              ? catalog
              : {
                  caseId: "created-case",
                  state: "AwaitingAssignment",
                  version: 1,
                },
        ),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  await screen.findByRole("option", { name: "Synthetic DX" });
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Demo study"), {
    target: { value: "opaque-demo" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create case" }));
  expect(
    await screen.findByText(/Case created. Reference: created-case/),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    "/bff/cases",
    expect.objectContaining({
      body: JSON.stringify({ demoStudyId: "opaque-demo" }),
      headers: expect.objectContaining({ "X-CSRF-TOKEN": "synthetic-token" }),
    }),
  );
  expect(
    screen.queryByRole("option", { name: "Synthetic DX" }),
  ).not.toBeInTheDocument();
});

test.each([
  [
    "duplicate-case",
    "A case already uses that demo study. Check Clinic cases for its saved state before selecting another study.",
  ],
  [
    "demo-study-not-found",
    "That demo study is no longer available. Reload this page.",
  ],
])(
  "catalog conflict %s produces a safe actionable error",
  async (code, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (path: string) =>
          new Response(
            JSON.stringify(
              path === "/auth/session"
                ? clinicSession
                : path === "/bff/demo-studies"
                  ? catalog
                  : { code },
            ),
            { status: path === "/bff/cases" ? 409 : 200 },
          ),
      ),
    );
    render(
      <MemoryRouter initialEntries={["/create"]}>
        <App />
      </MemoryRouter>,
    );
    await screen.findByRole("option", { name: "Synthetic DX" });
    fireEvent.change(screen.getByLabelText("Demo study"), {
      target: { value: "opaque-demo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create case" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  },
);

test("catalog failure prevents case creation and displays a safe error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? clinicSession
              : { code: "private-upstream-detail" },
          ),
          { status: path === "/auth/session" ? 200 : 503 },
        ),
    ),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Demo studies could not be loaded.",
  );
  expect(screen.getByRole("button", { name: "Create case" })).toBeDisabled();
});

test.each([false, true])(
  "assigned detail offers only the supported viewing action (development=%s)",
  async (development) => {
    vi.stubEnv("DEV", development);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (path: string) =>
          new Response(
            JSON.stringify(
              path === "/auth/session"
                ? {
                    ...clinicSession,
                    role: "radiologist",
                    landingRoute: "/assigned",
                  }
                : { caseId: "opaque-case", state: "Assigned", version: 2 },
            ),
          ),
      ),
    );
    render(
      <MemoryRouter initialEntries={["/cases/opaque-case"]}>
        <App />
      </MemoryRouter>,
    );
    await screen.findByText("opaque-case");
    if (development) {
      expect(
        screen.queryByRole("link", { name: "Open images" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          /Image viewing is available in the default Compose portal/,
        ),
      ).toBeVisible();
    } else {
      expect(screen.getByRole("link", { name: "Open images" })).toHaveAttribute(
        "href",
        "/images?case=opaque-case",
      );
      expect(screen.queryByText(/switch profiles/)).not.toBeInTheDocument();
    }
  },
);

test("idle fixed expiry clears content and cannot be extended by refresh", async () => {
  vi.useFakeTimers();
  const start = Date.now();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? Date.now() >= start + 1000
                ? session
                : { ...clinicSession, expiresInSeconds: 1 }
              : catalog,
          ),
        ),
    ),
  );
  try {
    render(
      <MemoryRouter initialEntries={["/create"]}>
        <App />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByLabelText("Demo study")).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      window.dispatchEvent(new Event("pageshow"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign in with Keycloak" }),
    ).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test("logout initiation emits a payload-free notification before native form submission", async () => {
  const sent: string[] = [];
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage(value: string) {
        sent.push(value);
      }
      close() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(path === "/auth/session" ? clinicSession : catalog),
        ),
    ),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  const button = await screen.findByRole("button", { name: "Sign out" });
  sent.length = 0;
  const nativeSubmit = vi
    .spyOn(HTMLFormElement.prototype, "submit")
    .mockImplementation(function (this: HTMLFormElement) {
      expect(sent).toEqual(["logout-started"]);
      expect(this.isConnected).toBe(true);
      expect(this.hidden).toBe(true);
    });
  try {
    fireEvent.submit(button.closest("form")!);
    expect(nativeSubmit).toHaveBeenCalledOnce();
    expect(document.querySelector("body > form")).toHaveAttribute(
      "action",
      "/auth/logout",
    );
    expect(document.querySelector("body > form")).toHaveAttribute(
      "method",
      "post",
    );
    expect(
      document.querySelector<HTMLInputElement>(
        "body > form input[name='__RequestVerificationToken']",
      )?.value,
    ).toBe("synthetic-token");
  } finally {
    nativeSubmit.mockRestore();
    document.querySelectorAll("body > form").forEach((form) => form.remove());
  }
  expect(sent).toEqual(["logout-started"]);
  expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
});

test("a logout hint suppresses a late authenticated refresh until explicit revalidation", async () => {
  let listener: ((event: { data: string }) => void) | null = null;
  let release!: (response: Response) => void;
  let pending = false;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      set onmessage(value: (event: { data: string }) => void) {
        listener = value;
      }
      postMessage() {}
      close() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/auth/session" && pending)
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      return new Response(
        JSON.stringify(path === "/auth/session" ? clinicSession : catalog),
      );
    }),
  );
  render(
    <MemoryRouter initialEntries={["/create"]}>
      <App />
    </MemoryRouter>,
  );
  await screen.findByRole("option", { name: "Synthetic DX" });
  pending = true;
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  await act(async () => {
    listener?.({ data: "logout-started" });
    release(new Response(JSON.stringify(clinicSession)));
  });
  expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Checking session");
  pending = false;
  await act(async () => {
    listener?.({ data: "session-changed" });
  });
  expect(await screen.findByLabelText("Demo study")).toBeVisible();
});

test("session request elapsed time is deducted from idle lifetime", async () => {
  vi.useFakeTimers();
  let release!: (response: Response) => void;
  let calls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls++;
      return calls === 1
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : new Response(JSON.stringify(session));
    }),
  );
  try {
    render(
      <MemoryRouter initialEntries={["/create"]}>
        <App />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
      release(
        new Response(JSON.stringify({ ...clinicSession, expiresInSeconds: 1 })),
      );
    });
    expect(screen.queryByLabelText("Demo study")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

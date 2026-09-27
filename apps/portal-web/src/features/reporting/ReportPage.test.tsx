import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../../app/App";
import { clearReportMemory } from "./reportMemory";
const draft = {
  caseId: "demo",
  state: "Draft",
  revision: 1,
  findings: "Saved fictional findings",
  impression: "Saved fictional impression",
  authorSubjectId: "demo-author",
  finalizedAt: null,
};
const session = {
  authenticated: true,
  role: "radiologist",
  sessionEpoch: "a",
  expiresInSeconds: 3600,
  antiforgeryToken: "token",
  landingRoute: "/assigned",
};
function mount() {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], {
    initialEntries: ["/assigned", "/cases/demo/report"],
  });
  render(<RouterProvider router={router} />);
  return router;
}
afterEach(() => {
  cleanup();
  clearReportMemory();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test("failed saves retain unsaved edits, block Back, and restore after temporary masking", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (_path: string, init?: RequestInit) =>
        new Response(
          JSON.stringify(
            _path === "/auth/session"
              ? session
              : init?.method === "PUT"
                ? { code: "persistence-unavailable" }
                : draft,
          ),
          { status: init?.method === "PUT" ? 503 : 200 },
        ),
    ),
  );
  const router = mount();
  fireEvent.change(await screen.findByLabelText("Findings"), {
    target: { value: "Unsaved fictional findings" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Your edits remain here",
  );
  expect(screen.getByLabelText("Findings")).toHaveValue(
    "Unsaved fictional findings",
  );
  expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
  vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => {
    await router.navigate(-1);
  });
  expect(window.confirm).toHaveBeenCalled();
  expect(screen.getByLabelText("Findings")).toHaveValue(
    "Unsaved fictional findings",
  );
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(screen.queryByLabelText("Findings")).not.toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(await screen.findByLabelText("Findings")).toHaveValue(
    "Unsaved fictional findings",
  );
});
test("account switch purges unsaved report text before restoring authorized view", async () => {
  let epoch = "a";
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? { ...session, sessionEpoch: epoch }
              : draft,
          ),
        ),
    ),
  );
  mount();
  fireEvent.change(await screen.findByLabelText("Findings"), {
    target: { value: "Old account unsaved text" },
  });
  epoch = "b";
  act(() => window.dispatchEvent(new Event("pageshow")));
  await waitFor(() =>
    expect(screen.getByLabelText("Findings")).toHaveValue(draft.findings),
  );
  expect(
    screen.queryByDisplayValue("Old account unsaved text"),
  ).not.toBeInTheDocument();
});

test("temporary report read failure keeps edits hidden until authorized retry", async () => {
  let failRead = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? session
              : failRead
                ? { code: "persistence-unavailable" }
                : draft,
          ),
          { status: path !== "/auth/session" && failRead ? 503 : 200 },
        ),
    ),
  );
  mount();
  fireEvent.change(await screen.findByLabelText("Findings"), {
    target: { value: "Retained after outage" },
  });
  failRead = true;
  act(() => window.dispatchEvent(new Event("pagehide")));
  act(() => window.dispatchEvent(new Event("pageshow")));
  await screen.findByRole("button", { name: "Retry loading report" });
  expect(screen.queryByLabelText("Findings")).not.toBeInTheDocument();
  failRead = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry loading report" }));
  expect(await screen.findByLabelText("Findings")).toHaveValue(
    "Retained after outage",
  );
});

test("CSRF rejection preserves authorized edits for session recheck", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string, init?: RequestInit) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? session
              : init?.method === "PUT"
                ? { code: "csrf-rejected" }
                : draft,
          ),
          { status: init?.method === "PUT" ? 403 : 200 },
        ),
    ),
  );
  mount();
  fireEvent.change(await screen.findByLabelText("Findings"), {
    target: { value: "Retained after CSRF rejection" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Recheck session");
  expect(screen.getByLabelText("Findings")).toHaveValue(
    "Retained after CSRF rejection",
  );
  fireEvent.click(screen.getByRole("button", { name: "Recheck session" }));
  expect(await screen.findByLabelText("Findings")).toHaveValue(
    "Retained after CSRF rejection",
  );
});

test("session expiry removes protected text and prevents a pending save from restoring it", async () => {
  let expired = false;
  let finishSave: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT")
        return new Promise<Response>((resolve) => {
          finishSave = resolve;
        });
      return new Response(
        JSON.stringify(
          path === "/auth/session"
            ? expired
              ? { authenticated: false, antiforgeryToken: "" }
              : session
            : draft,
        ),
      );
    }),
  );
  mount();
  fireEvent.change(await screen.findByLabelText("Findings"), {
    target: { value: "Protected pending edit" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expired = true;
  act(() => window.dispatchEvent(new Event("aliss-session-invalidated")));
  expect(
    await screen.findByRole("button", { name: "Sign in with Keycloak" }),
  ).toBeVisible();
  await act(async () =>
    finishSave?.(
      new Response(
        JSON.stringify({
          ...draft,
          findings: "Protected pending edit",
          revision: 2,
        }),
      ),
    ),
  );
  expect(
    screen.queryByDisplayValue("Protected pending edit"),
  ).not.toBeInTheDocument();
});

test("changing report route cannot expose the previous case while the next request waits or fails", async () => {
  let denyNext: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.includes("/other/"))
        return new Promise<Response>((resolve) => {
          denyNext = resolve;
        });
      return new Response(
        JSON.stringify(path === "/auth/session" ? session : draft),
      );
    }),
  );
  const router = mount();
  await screen.findByLabelText("Findings");
  await act(async () => {
    await router.navigate("/cases/other/report");
  });
  expect(screen.queryByDisplayValue(draft.findings)).not.toBeInTheDocument();
  await act(async () =>
    denyNext?.(
      new Response(JSON.stringify({ code: "case-not-found" }), { status: 404 }),
    ),
  );
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByDisplayValue(draft.findings)).not.toBeInTheDocument();
});

test.each([409, 503])(
  "save response %s preserves edits and gives safe conflict or uncertain-outcome guidance",
  async (status) => {
    let finish!: (response: Response) => void;
    const mutations = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init?: RequestInit) => {
        if (init?.method === "PUT") return mutations();
        return new Response(
          JSON.stringify(path === "/auth/session" ? session : draft),
        );
      }),
    );
    mount();
    fireEvent.change(await screen.findByLabelText("Findings"), {
      target: { value: "Retained fictional changes" },
    });
    const form = screen
      .getByRole("button", { name: "Save draft" })
      .closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(mutations).toHaveBeenCalledOnce();
    await act(async () =>
      finish(
        new Response(
          JSON.stringify({
            code: status === 409 ? "stale-etag" : "persistence-unavailable",
          }),
          { status },
        ),
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      status === 409
        ? "no changes were overwritten"
        : "saved outcome is unknown",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Reload the saved report/,
    );
    expect(screen.getByLabelText("Findings")).toHaveValue(
      "Retained fictional changes",
    );
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved report" }),
    );
    expect(window.confirm).toHaveBeenCalled();
    expect(screen.getByLabelText("Findings")).toHaveValue(
      "Retained fictional changes",
    );
  },
);

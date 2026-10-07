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
  versionNumber: null,
  currentVersion: null,
  predecessorVersion: null,
  amendmentReason: null,
  contentSha256: null,
  hashFormat: null,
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

const finalReport = {
  ...draft,
  state: "Final",
  versionNumber: 1,
  currentVersion: 1,
  finalizedAt: "2026-10-01T12:00:00Z",
  contentSha256: "a".repeat(64),
  hashFormat: "aliss-report-content-v1",
};
const amendment = {
  ...draft,
  revision: 2,
  currentVersion: 1,
  predecessorVersion: 1,
  amendmentReason: "<script>fictional reason</script>",
};

test("starting an amendment keeps the final visible until explicit draft editing; reason is fixed and escaped", async () => {
  const fetchMock = vi.fn<
    (path: string, init?: RequestInit) => Promise<Response>
  >(
    async (path: string) =>
      new Response(
        JSON.stringify(
          path === "/auth/session"
            ? session
            : path.endsWith("/amendments") || path.endsWith("/draft")
              ? amendment
              : finalReport,
        ),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  mount();
  await screen.findByText(/Current final · Version 1/);
  fireEvent.change(screen.getByLabelText("Amendment reason"), {
    target: { value: amendment.amendmentReason },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start amendment" }));
  await screen.findByText(/Amendment started/);
  expect(screen.getByText(/Current final · Version 1/)).toBeVisible();
  expect(screen.queryByLabelText("Findings")).not.toBeInTheDocument();
  const begin = fetchMock.mock.calls.find(([path]) =>
    path.endsWith("/amendments"),
  );
  expect(begin?.[1]?.body).toBe(
    JSON.stringify({ reason: amendment.amendmentReason }),
  );
  expect(begin?.[1]?.headers).toMatchObject({
    "If-Match": '"1"',
    "X-CSRF-TOKEN": "token",
  });
  fireEvent.click(screen.getByRole("button", { name: "Edit amendment draft" }));
  expect(await screen.findByLabelText("Findings")).toHaveValue(draft.findings);
  expect(screen.getByText(/Fixed reason:/)).toHaveTextContent(
    amendment.amendmentReason,
  );
  expect(document.querySelector("script")).toBeNull();
  expect(screen.queryByLabelText("Amendment reason")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Print / Save as PDF" }),
  ).not.toBeInTheDocument();
});

test("history loads bounded pages and prints only the explicitly selected historical final", async () => {
  const current = {
    ...finalReport,
    versionNumber: 2,
    currentVersion: 2,
    revision: 3,
    predecessorVersion: 1,
    amendmentReason: "Fictional correction",
    findings: "Current fictional text",
  };
  const historical = {
    ...finalReport,
    currentVersion: 2,
    findings: "Original fictional text",
  };
  const fetchMock = vi.fn(
    async (path: string) =>
      new Response(
        JSON.stringify(
          path === "/auth/session"
            ? { ...session, role: "clinic-user", landingRoute: "/clinic-cases" }
            : path.endsWith("/versions/1")
              ? historical
              : path.endsWith("/versions?before=2")
                ? { items: [historical], nextBefore: null, currentVersion: 2 }
                : path.endsWith("/versions")
                  ? { items: [current], nextBefore: 2, currentVersion: 2 }
                  : current,
        ),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  mount();
  await screen.findByText("Current fictional text");
  expect(screen.queryByLabelText("Amendment reason")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "View finalized history" }),
  );
  await screen.findByRole("button", { name: "Version 2 (current)" });
  fireEvent.click(screen.getByRole("button", { name: "Older versions" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Version 1 (historical)" }),
  );
  await screen.findByText(/Historical final · Version 1 · Current version 2/);
  expect(screen.getByText("Original fictional text")).toBeVisible();
  expect(screen.queryByText("Current fictional text")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Print / Save as PDF" }));
  expect(print).toHaveBeenCalledOnce();
});

test("an exact-revision finalization retry is labeled historical when a later final exists", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (path: string) =>
        new Response(
          JSON.stringify(
            path === "/auth/session"
              ? session
              : path.endsWith("/finalize")
                ? { ...finalReport, currentVersion: 2 }
                : draft,
          ),
        ),
    ),
  );
  mount();
  await screen.findByLabelText("Findings");
  fireEvent.click(screen.getByRole("button", { name: "Finalize report" }));
  await screen.findByText(/Historical final · Version 1 · Current version 2/);
  expect(screen.queryByText(/Current final ·/)).not.toBeInTheDocument();
});

test("session invalidation purges pending reason and ignores a delayed history response", async () => {
  let expired = false;
  let complete!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.endsWith("/versions"))
        return new Promise<Response>((resolve) => {
          complete = resolve;
        });
      return new Response(
        JSON.stringify(
          path === "/auth/session"
            ? expired
              ? { authenticated: false, antiforgeryToken: "" }
              : session
            : finalReport,
        ),
      );
    }),
  );
  mount();
  fireEvent.change(await screen.findByLabelText("Amendment reason"), {
    target: { value: "Protected pending reason" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "View finalized history" }),
  );
  expired = true;
  act(() => window.dispatchEvent(new Event("aliss-session-invalidated")));
  await screen.findByRole("button", { name: "Sign in with Keycloak" });
  await act(async () =>
    complete(
      new Response(
        JSON.stringify({
          items: [finalReport],
          nextBefore: null,
          currentVersion: 1,
        }),
      ),
    ),
  );
  expect(
    screen.queryByDisplayValue("Protected pending reason"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Version 1 (current)" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(draft.findings)).not.toBeInTheDocument();
});

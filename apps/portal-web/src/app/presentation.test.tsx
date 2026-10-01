import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";

const session = {
  authenticated: true,
  role: "dispatcher",
  sessionEpoch: "demo",
  expiresInSeconds: 3600,
  antiforgeryToken: "token",
  landingRoute: "/dispatch",
};
const item = { caseId: "demo-case", state: "AwaitingAssignment", version: 1 };
function mount(path = "/dispatch") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function worklist(body: unknown = [item]) {
  return new Response(JSON.stringify({ items: body, nextCursor: null }));
}
function dispatchFetch(
  mutation: () => Promise<Response>,
  read: () => Response = () => worklist(),
  expired: () => boolean = () => false,
) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/auth/session")
      return new Response(
        JSON.stringify(
          expired()
            ? { authenticated: false, antiforgeryToken: "token" }
            : session,
        ),
      );
    if (init?.method === "PUT") return mutation();
    if (path.startsWith("/bff/assignment-targets"))
      return worklist([
        { subjectId: "reader", displayLabel: "Demo Radiologist" },
      ]);
    return read();
  });
}
async function select() {
  fireEvent.change(await screen.findByLabelText("Eligible radiologist"), {
    target: { value: "reader" },
  });
}
test("pending assignment submits once and only confirms success after the response", async () => {
  let resolve!: (value: Response) => void;
  const mutation = vi.fn(
    () =>
      new Promise<Response>((r) => {
        resolve = r;
      }),
  );
  vi.stubGlobal("fetch", dispatchFetch(mutation));
  mount();
  await select();
  const button = screen.getByRole("button", { name: "Assign" });
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(mutation).toHaveBeenCalledOnce();
  expect(button).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Assigning case");
  await act(async () => resolve(new Response(null, { status: 204 })));
  expect(screen.getByRole("status")).toHaveTextContent("Case assigned.");
});
test.each([
  [409, "The case changed; this assignment was not applied."],
  [503, "Assignment could not be confirmed and may already have succeeded."],
])(
  "assignment response %s gives distinct reconciliation guidance",
  async (status, message) => {
    vi.stubGlobal(
      "fetch",
      dispatchFetch(
        async () =>
          new Response(
            JSON.stringify({
              code:
                status === 409
                  ? "invalid-transition"
                  : "persistence-unavailable",
            }),
            { status },
          ),
      ),
    );
    mount();
    await select();
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(message),
    );
    expect(screen.getByRole("status")).toHaveTextContent("latest saved state");
  },
);
test("interrupted assignment with failed refresh blocks stale actions until explicit refresh succeeds", async () => {
  let outage = false;
  vi.stubGlobal(
    "fetch",
    dispatchFetch(
      async () => {
        outage = true;
        throw new TypeError("network");
      },
      () => {
        if (outage) throw new TypeError("network");
        return worklist();
      },
    ),
  );
  mount();
  await select();
  fireEvent.click(screen.getByRole("button", { name: "Assign" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Refresh the worklist to check the saved state",
    ),
  );
  expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();
  outage = false;
  fireEvent.click(screen.getByRole("button", { name: "Refresh worklist" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Assign" })).toBeEnabled(),
  );
});
test("late assignment response cannot restore protected content after expiry", async () => {
  let resolve!: (value: Response) => void;
  let expired = false;
  vi.stubGlobal(
    "fetch",
    dispatchFetch(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
      undefined,
      () => expired,
    ),
  );
  mount();
  await select();
  fireEvent.click(screen.getByRole("button", { name: "Assign" }));
  expired = true;
  act(() => window.dispatchEvent(new Event("aliss-session-invalidated")));
  await screen.findByRole("button", { name: "Sign in with Keycloak" });
  await act(async () => resolve(new Response(null, { status: 204 })));
  expect(screen.queryByText(/demo-case/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Case assigned/)).not.toBeInTheDocument();
});
test("clinic labels disclose only assignment and authorized final report availability", async () => {
  const fetcher = vi.fn(async (path: string) =>
    path === "/auth/session"
      ? new Response(
          JSON.stringify({
            ...session,
            role: "clinic-user",
            landingRoute: "/clinic-cases",
          }),
        )
      : worklist([
          {
            ...item,
            caseId: "no-report",
            state: "Assigned",
            reportAvailable: false,
          },
          {
            ...item,
            caseId: "draft-report",
            state: "Assigned",
            reportAvailable: false,
          },
          {
            ...item,
            caseId: "final-report",
            state: "Assigned",
            reportAvailable: true,
          },
        ]),
  );
  vi.stubGlobal("fetch", fetcher);
  mount("/clinic-cases");
  await screen.findByRole("link", { name: "Open finalized report" });
  expect(screen.getByText("Signed in as Clinic User")).toBeVisible();
  expect(screen.getAllByText("Report not yet available")).toHaveLength(2);
  expect(
    screen.getAllByText("Assignment: Assigned to radiologist"),
  ).toHaveLength(3);
  expect(
    screen.queryByText(/draft exists|report in progress/i),
  ).not.toBeInTheDocument();
  expect(fetcher.mock.calls.every(([path]) => !path.includes("/report"))).toBe(
    true,
  );
});
test("create case interruption preserves selection and points to saved clinic state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("network");
      return new Response(
        JSON.stringify(
          path === "/auth/session"
            ? { ...session, role: "clinic-user", landingRoute: "/create" }
            : { items: [{ demoStudyId: "study", label: "Synthetic study" }] },
        ),
      );
    }),
  );
  mount("/create");
  await screen.findByRole("option", { name: "Synthetic study" });
  fireEvent.change(screen.getByLabelText("Demo study"), {
    target: { value: "study" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create case" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check Clinic cases before trying again",
  );
  expect(screen.getByLabelText("Demo study")).toHaveValue("study");
  expect(
    screen.getByRole("link", { name: "Back to clinic cases" }),
  ).toHaveAttribute("href", "/clinic-cases");
});

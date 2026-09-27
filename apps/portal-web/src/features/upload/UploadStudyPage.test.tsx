import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { UploadStudyPage, validateSelection } from "./UploadStudyPage";
import {
  ApiError,
  beginUpload,
  createCase,
  uploadFiles,
} from "../../api/client";
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({
    session: { authenticated: true, antiforgeryToken: "token" },
  }),
}));
vi.mock("../../api/client", async (original) => ({
  ...(await original<typeof import("../../api/client")>()),
  beginUpload: vi.fn(),
  uploadFiles: vi.fn(),
  createCase: vi.fn(),
}));
const file = new File(["synthetic"], "synthetic.dcm");
beforeEach(() => {
  vi.mocked(beginUpload).mockResolvedValue({
    uploadId: "one",
    status: "receiving",
  });
  vi.mocked(uploadFiles).mockResolvedValue({
    uploadId: "one",
    status: "ready",
    demoStudyId: "catalog-one",
  });
  vi.mocked(createCase).mockResolvedValue({
    caseId: "case-one",
    state: "AwaitingAssignment",
    version: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
test("picker enables case creation only after accepted batch and blocks repeated creation", async () => {
  render(
    <MemoryRouter>
      <UploadStudyPage />
    </MemoryRouter>,
  );
  expect(screen.queryByRole("button", { name: "Create case" })).toBeNull();
  fireEvent.change(screen.getByLabelText("DICOM files"), {
    target: { files: [file] },
  });
  const button = screen.getByRole("button", { name: "Upload selected files" });
  fireEvent.click(button);
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("button", { name: "Create case" }));
  await screen.findByText(/Case created/);
  expect(beginUpload).toHaveBeenCalledTimes(1);
  expect(createCase).toHaveBeenCalledExactlyOnceWith(
    "catalog-one",
    "token",
    expect.any(AbortSignal),
  );
  expect(screen.queryByRole("button", { name: "Create case" })).toBeNull();
});
test("drop failure publishes no case control and retries the same upload", async () => {
  vi.mocked(uploadFiles).mockRejectedValueOnce(
    new ApiError(503, "upload-failed"),
  );
  render(
    <MemoryRouter>
      <UploadStudyPage />
    </MemoryRouter>,
  );
  fireEvent.drop(screen.getByRole("region", { name: "DICOM file drop area" }), {
    dataTransfer: { files: [file] },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Upload selected files" }),
  );
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Create case" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry upload" }));
  await screen.findByRole("button", { name: "Create case" });
  expect(beginUpload).toHaveBeenCalledTimes(1);
  expect(uploadFiles).toHaveBeenCalledTimes(2);
  expect(vi.mocked(uploadFiles).mock.calls.map((call) => call[0])).toEqual([
    "one",
    "one",
  ]);
});
test("unmount aborts pending transfer and never creates a case", async () => {
  vi.mocked(uploadFiles).mockImplementation(() => new Promise(() => {}));
  const view = render(
    <MemoryRouter>
      <UploadStudyPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("DICOM files"), {
    target: { files: [file] },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Upload selected files" }),
  );
  await waitFor(() => expect(uploadFiles).toHaveBeenCalled());
  const signal = vi.mocked(uploadFiles).mock.calls[0][3];
  view.unmount();
  expect(signal.aborted).toBe(true);
  expect(createCase).not.toHaveBeenCalled();
});
test("selection limits reject count, empty, individual and total bytes", () => {
  const sized = (size: number) => ({ size }) as File;
  expect(validateSelection([])).toMatch(/at least/);
  expect(validateSelection(Array(17).fill(file))).toMatch(/16/);
  expect(validateSelection([sized(0)])).toMatch(/Empty/);
  expect(validateSelection([sized(12 * 1024 * 1024 + 1)])).toMatch(/12 MiB/);
  expect(validateSelection(Array(6).fill(sized(12 * 1024 * 1024)))).toMatch(
    /64 MiB/,
  );
  expect(validateSelection([file])).toBe("");
});

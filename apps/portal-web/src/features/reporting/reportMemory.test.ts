import { afterEach, expect, test } from "vitest";
import {
  clearReportMemory,
  setReportEpoch,
  rememberReportEdit,
  readReportEdit,
  type ReportEdit,
} from "./reportMemory";
const edit: ReportEdit = {
  report: {
    caseId: "case",
    state: "Draft",
    revision: 1,
    findings: "saved",
    impression: "saved",
    authorSubjectId: "demo",
    finalizedAt: null,
    versionNumber: null,
    currentVersion: null,
    predecessorVersion: null,
    amendmentReason: null,
    contentSha256: null,
    hashFormat: null,
  },
  findings: "unsaved fictional edit",
  impression: "fictional",
};
afterEach(clearReportMemory);
test("same-session revalidation retains authorized edits and saved baseline", () => {
  setReportEpoch("epoch-a");
  rememberReportEdit("epoch-a", "case", edit);
  setReportEpoch("epoch-a");
  expect(readReportEdit("epoch-a", "case")).toEqual(edit);
  expect(readReportEdit("epoch-a", "case")?.report.findings).toBe("saved");
});
test("logout purge rejects late refill and identity changes remove old edits", () => {
  setReportEpoch("epoch-a");
  rememberReportEdit("epoch-a", "case", edit);
  clearReportMemory();
  rememberReportEdit("epoch-a", "case", edit);
  expect(readReportEdit("epoch-a", "case")).toBeUndefined();
  setReportEpoch("epoch-b");
  rememberReportEdit("epoch-a", "case", edit);
  expect(readReportEdit("epoch-b", "case")).toBeUndefined();
});
test("anonymous expiry removes edits and memory holds only one case", () => {
  setReportEpoch("epoch-a");
  rememberReportEdit("epoch-a", "case", edit);
  rememberReportEdit("epoch-a", "other", edit);
  expect(readReportEdit("epoch-a", "case")).toBeUndefined();
  setReportEpoch(null);
  expect(readReportEdit("epoch-a", "other")).toBeUndefined();
});

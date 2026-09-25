import type { Report } from "../../api/client";

export type ReportEdit = {
  report: Report;
  findings: string;
  impression: string;
};
let epoch: string | null = null;
const drafts = new Map<string, ReportEdit>();
export function clearReportMemory() {
  epoch = null;
  drafts.clear();
}
export function setReportEpoch(next: string | null) {
  if (next !== epoch) {
    clearReportMemory();
    epoch = next;
  }
}
export function readReportEdit(sessionEpoch: string, caseId: string) {
  return epoch === sessionEpoch ? drafts.get(caseId) : undefined;
}
export function rememberReportEdit(
  sessionEpoch: string,
  caseId: string,
  edit: ReportEdit,
) {
  if (epoch === sessionEpoch) {
    drafts.clear();
    drafts.set(caseId, edit);
  }
}
export function discardReportEdit(caseId: string) {
  drafts.delete(caseId);
}

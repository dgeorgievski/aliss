import type { CaseItem, Role } from "../api/client";

// Assignment and report availability are separate authorized projections.
export const assignmentLabel = (state: CaseItem["state"]): string =>
  state === "Assigned" ? "Assigned to radiologist" : "Awaiting assignment";
export const roleLabel: Record<Role, string> = {
  "clinic-user": "Clinic User",
  dispatcher: "Dispatcher",
  radiologist: "Radiologist",
  administrator: "Administrator",
};

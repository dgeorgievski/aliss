import { useEffect, useState } from "react";
import {
  ApiError,
  assignCase,
  getAwaitingCases,
  getTargets,
  type AssignmentTarget,
  type CaseItem,
} from "../../api/client";
import { useAuth } from "../../auth/AuthContext";

export function DispatchPage() {
  const { session } = useAuth();
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [targets, setTargets] = useState<AssignmentTarget[]>([]);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("Loading awaiting cases…");
  const load = async (cursor?: string | null) => {
    setLoading(true);
    const controller = new AbortController();
    try {
      const [casePage, targetPage] = await Promise.all([
        getAwaitingCases(controller.signal, cursor),
        getTargets(controller.signal),
      ]);
      setCases((previous) =>
        cursor ? [...previous, ...casePage.items] : casePage.items,
      );
      setNextCursor(casePage.nextCursor);
      setTargets(targetPage.items);
      setStatus(casePage.items.length ? "" : "No cases await assignment.");
    } catch {
      setStatus("The dispatch worklist is unavailable.");
    } finally {
      setLoading(false);
    }
    return () => controller.abort();
  };
  useEffect(() => {
    void load();
  }, []);
  const assign = async (item: CaseItem) => {
    const subject = selection[item.caseId];
    if (!subject || !session?.authenticated) return;
    setStatus("Assigning case…");
    try {
      await assignCase(item, subject, session.antiforgeryToken);
      setSelection((current) => ({ ...current, [item.caseId]: "" }));
      await load();
      setStatus("Case assigned.");
    } catch (reason) {
      setSelection((current) => ({ ...current, [item.caseId]: "" }));
      await load();
      setStatus(
        reason instanceof ApiError &&
          (reason.status === 409 || reason.status === 412)
          ? "The case changed. The worklist was refreshed."
          : "The case could not be assigned.",
      );
    }
  };
  return (
    <section>
      <h1>Dispatch awaiting cases</h1>
      {status && <p role="status">{status}</p>}
      <ul className="case-list">
        {cases.map((item) => (
          <li key={item.caseId}>
            <span>
              Case {item.caseId} · version {item.version}
            </span>
            <label htmlFor={`target-${item.caseId}`}>
              Eligible radiologist
            </label>
            <select
              id={`target-${item.caseId}`}
              value={selection[item.caseId] ?? ""}
              onChange={(event) =>
                setSelection((current) => ({
                  ...current,
                  [item.caseId]: event.target.value,
                }))
              }
            >
              <option value="">Select a radiologist</option>
              {targets.map((target) => (
                <option key={target.subjectId} value={target.subjectId}>
                  {target.displayLabel}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selection[item.caseId]}
              onClick={() => void assign(item)}
            >
              Assign
            </button>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(nextCursor)}
        >
          Load more cases
        </button>
      )}
    </section>
  );
}

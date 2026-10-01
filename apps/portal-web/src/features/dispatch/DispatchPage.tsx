import { useEffect, useRef, useState } from "react";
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
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const [targets, setTargets] = useState<AssignmentTarget[]>([]);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("Loading awaiting cases…");
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const load = async (signal: AbortSignal, cursor?: string | null) => {
    setLoading(true);
    try {
      const [casePage, targetPage] = await Promise.all([
        getAwaitingCases(signal, cursor),
        getTargets(signal),
      ]);
      if (signal.aborted) return false;
      setCases((previous) =>
        cursor ? [...previous, ...casePage.items] : casePage.items,
      );
      setNextCursor(casePage.nextCursor);
      setTargets(targetPage.items);
      setStale(false);
      setStatus(
        casePage.items.length
          ? ""
          : "No cases await assignment. Cases appear here after the clinic uploads a study and creates a case.",
      );
      return true;
    } catch {
      if (!signal.aborted) {
        setStale(true);
        setStatus(
          "The worklist could not be refreshed. Refresh the worklist before assigning a case.",
        );
      }
      return false;
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void load(request.signal);
    return () => request.abort();
  }, []);
  const refresh = async (cursor?: string | null) => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || locked.current || loading) return;
    locked.current = true;
    try {
      await load(signal, cursor);
    } finally {
      locked.current = false;
    }
  };
  const assign = async (item: CaseItem) => {
    const subject = selection[item.caseId];
    const signal = controller.current?.signal;
    if (
      !subject ||
      !session?.authenticated ||
      !signal ||
      signal.aborted ||
      locked.current ||
      loading ||
      stale
    )
      return;
    locked.current = true;
    setPending(true);
    setStatus("Assigning case…");
    try {
      await assignCase(item, subject, session.antiforgeryToken, signal);
      if (signal.aborted) return;
      setSelection((current) => ({ ...current, [item.caseId]: "" }));
      const refreshed = await load(signal);
      if (!signal.aborted)
        setStatus(
          refreshed
            ? "Case assigned. The Radiologist can now open its images and report from Assigned cases."
            : "Case assigned, but the worklist could not be refreshed. Refresh the worklist before assigning another case.",
        );
    } catch (reason) {
      if (signal.aborted) return;
      const refreshed = await load(signal);
      if (signal.aborted) return;
      const reconciliation = refreshed
        ? "The worklist now shows the latest saved state."
        : "Refresh the worklist to check the saved state before trying again.";
      setStatus(
        reason instanceof ApiError && [409, 412].includes(reason.status)
          ? `The case changed; this assignment was not applied. ${reconciliation}`
          : reason instanceof ApiError &&
              reason.status >= 400 &&
              reason.status < 500
            ? `The assignment was rejected. Recheck the selected radiologist and your session. ${reconciliation}`
            : `Assignment could not be confirmed and may already have succeeded. ${reconciliation} Only cases still awaiting assignment can be assigned.`,
      );
    } finally {
      locked.current = false;
      if (!signal.aborted) setPending(false);
    }
  };
  return (
    <section>
      <h1>Dispatch awaiting cases</h1>
      <p>
        Select an eligible radiologist, then assign the case. Assigned cases
        leave this list.
      </p>
      {status && <p role="status">{status}</p>}
      <button
        type="button"
        disabled={loading || pending}
        onClick={() => void refresh()}
      >
        Refresh worklist
      </button>
      <ul className="case-list">
        {cases.map((item) => (
          <li key={item.caseId}>
            <span>Case {item.caseId} · Awaiting assignment</span>
            <label htmlFor={`target-${item.caseId}`}>
              Eligible radiologist
            </label>
            <select
              id={`target-${item.caseId}`}
              disabled={loading || pending || stale}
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
              disabled={!selection[item.caseId] || loading || pending || stale}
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
          disabled={loading || pending}
          onClick={() => void refresh(nextCursor)}
        >
          Load more cases
        </button>
      )}
    </section>
  );
}

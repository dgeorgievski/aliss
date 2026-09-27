import { assignmentLabel } from "../../app/presentation";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getClinicCases, type ClinicCase } from "../../api/client";
export function ClinicCasesPage() {
  const [items, setItems] = useState<ClinicCase[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void getClinicCases(request.signal)
      .then((page) => {
        if (!request.signal.aborted) {
          setItems(page.items);
          setCursor(page.nextCursor);
        }
      })
      .catch(() => {
        if (!request.signal.aborted)
          setError(
            "Clinic cases could not be loaded. Reload this page to check the latest saved state.",
          );
      })
      .finally(() => {
        if (!request.signal.aborted) setBusy(false);
      });
    return () => request.abort();
  }, []);
  const more = async () => {
    setBusy(true);
    const signal = controller.current?.signal;
    try {
      const page = await getClinicCases(signal, cursor);
      if (!signal?.aborted) {
        setItems((previous) => [...previous, ...page.items]);
        setCursor(page.nextCursor);
      }
    } catch {
      if (!signal?.aborted)
        setError("More cases could not be loaded. Try Load more cases again.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  };
  return (
    <section>
      <h1>Clinic cases</h1>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Loading cases…</p>}
      {!busy && !items.length && !error && (
        <p>
          No cases yet. <Link to="/upload">Upload a study</Link>, then create
          its case for assignment.
        </p>
      )}
      <ul className="case-list">
        {items.map((item) => (
          <li key={item.caseId}>
            <span>Case {item.caseId}</span>
            <span>Assignment: {assignmentLabel(item.state)}</span>
            {item.reportAvailable ? (
              <Link to={`/cases/${encodeURIComponent(item.caseId)}/report`}>
                Open finalized report
              </Link>
            ) : (
              <span>Report not yet available</span>
            )}
          </li>
        ))}
      </ul>
      {cursor && (
        <button disabled={busy} onClick={() => void more()}>
          Load more cases
        </button>
      )}
    </section>
  );
}

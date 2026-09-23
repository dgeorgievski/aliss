import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getAssignedCases, type CaseItem } from "../../api/client";

export function AssignedCasesPage() {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Loading assigned cases…");
  useEffect(() => {
    const controller = new AbortController();
    void getAssignedCases(controller.signal)
      .then((page) => {
        setCases(page.items);
        setNextCursor(page.nextCursor);
        setStatus(page.items.length ? "" : "No cases are assigned to you.");
      })
      .catch(() => setStatus("The assigned worklist is unavailable."));
    return () => controller.abort();
  }, []);
  const loadMore = async () => {
    if (!nextCursor || loading) return;
    setLoading(true);
    try {
      const page = await getAssignedCases(undefined, nextCursor);
      setCases((previous) => [...previous, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch {
      setStatus("The assigned worklist is unavailable.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section>
      <h1>Assigned cases</h1>
      {status && <p role="status">{status}</p>}
      <ul>
        {cases.map((item) => (
          <li key={item.caseId}>
            <Link to={`/cases/${encodeURIComponent(item.caseId)}`}>
              Case {item.caseId}
            </Link>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadMore()}
        >
          Load more cases
        </button>
      )}
    </section>
  );
}

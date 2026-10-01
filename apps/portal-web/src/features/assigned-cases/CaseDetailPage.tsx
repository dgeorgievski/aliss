import { assignmentLabel } from "../../app/presentation";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getCase, type CaseItem } from "../../api/client";

export function CaseDetailPage() {
  const { caseId = "" } = useParams();
  const [item, setItem] = useState<CaseItem | null>(null);
  const [status, setStatus] = useState("Loading case…");
  useEffect(() => {
    const controller = new AbortController();
    setItem(null);
    setStatus("Loading case…");
    void getCase(caseId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setItem(value);
        setStatus("");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setStatus("This case is unavailable or you do not have access.");
      });
    return () => controller.abort();
  }, [caseId]);
  return (
    <section>
      <nav aria-label="Case navigation">
        <Link to="/assigned">Back to assigned cases</Link>
      </nav>
      <h1>Case detail</h1>
      {status && <p role="status">{status}</p>}
      {item && (
        <>
          <dl>
            <dt>Case reference</dt>
            <dd>{item.caseId}</dd>
            <dt>Assignment</dt>
            <dd>{assignmentLabel(item.state)}</dd>
          </dl>
          <p>
            View the images, then open the report to draft, review, or read the
            finalized result.
          </p>
          <p>
            <Link to={`/cases/${encodeURIComponent(item.caseId)}/report`}>
              Open report
            </Link>
          </p>
          {item.state === "Assigned" &&
            (import.meta.env.DEV ? (
              <p>
                Image viewing is available in the default Compose portal. Follow
                the synthetic viewing runbook to switch profiles.
              </p>
            ) : (
              <a href={`/images?case=${encodeURIComponent(item.caseId)}`}>
                Open images
              </a>
            ))}
        </>
      )}
    </section>
  );
}

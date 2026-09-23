import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getCase, type CaseItem } from "../../api/client";

export function CaseDetailPage() {
  const { caseId = "" } = useParams();
  const [item, setItem] = useState<CaseItem | null>(null);
  const [status, setStatus] = useState("Loading case…");
  useEffect(() => {
    const controller = new AbortController();
    void getCase(caseId, controller.signal)
      .then((value) => {
        setItem(value);
        setStatus("");
      })
      .catch(() =>
        setStatus("This case is unavailable or you do not have access."),
      );
    return () => controller.abort();
  }, [caseId]);
  return (
    <section>
      <h1>Case detail</h1>
      {status && <p role="status">{status}</p>}
      {item && (
        <dl>
          <dt>Case reference</dt>
          <dd>{item.caseId}</dd>
          <dt>State</dt>
          <dd>{item.state}</dd>
          <dt>Version</dt>
          <dd>{item.version}</dd>
        </dl>
      )}
    </section>
  );
}

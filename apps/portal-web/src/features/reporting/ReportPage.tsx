import { useEffect, useRef, useState } from "react";
import { Link, useBlocker, useParams } from "react-router-dom";
import {
  ApiError,
  finalizeReport,
  getReport,
  saveReport,
} from "../../api/client";
import { useAuth } from "../../auth/AuthContext";
import {
  discardReportEdit,
  readReportEdit,
  rememberReportEdit,
  type ReportEdit,
} from "./reportMemory";

const leaveMessage = "You have unsaved report changes. Leave and discard them?";
export function ReportPage() {
  const { caseId = "" } = useParams();
  const { session, refresh } = useAuth();
  const epoch = session?.authenticated ? session.sessionEpoch : "";
  const canEdit = session?.authenticated && session.role === "radiologist";
  const [loadedEdit, setEdit] = useState<ReportEdit | null>(null);
  const edit = loadedEdit?.report.caseId === caseId ? loadedEdit : null;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const dirty =
    !!edit &&
    edit.report.state === "Draft" &&
    (edit.findings !== edit.report.findings ||
      edit.impression !== edit.report.impression);
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (window.confirm(leaveMessage)) {
        discardReportEdit(caseId);
        blocker.proceed();
      } else blocker.reset();
    }
  }, [blocker, caseId]);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (readReportEdit(epoch, caseId)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const externalLink = (event: MouseEvent) => {
      const target =
        event.target instanceof Element ? event.target.closest("a") : null;
      if (
        target &&
        (target.pathname === "/images" || target.origin !== location.origin) &&
        !window.confirm(leaveMessage)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", externalLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", externalLink, true);
    };
  }, [dirty, epoch, caseId]);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    setEdit(null);
    setError("");
    void getReport(caseId, request.signal)
      .then((report) => {
        if (request.signal.aborted) return;
        if (report.state === "Final") discardReportEdit(caseId);
        const stored = readReportEdit(epoch, caseId);
        const retained =
          stored && report.state === "Draft"
            ? stored
            : {
                report,
                findings: report.findings,
                impression: report.impression,
              };
        setEdit(retained);
        if (
          stored &&
          stored.report.revision !== report.revision &&
          report.state === "Draft"
        )
          setError(
            "The saved report changed while you were away. Your edits remain here; reload the saved report before reconciling and saving.",
          );
      })
      .catch((failure) => {
        if (!request.signal.aborted) {
          setEdit(null);
          if (
            failure instanceof ApiError &&
            [401, 403, 404].includes(failure.status)
          )
            discardReportEdit(caseId);
          setError("This report is unavailable or you do not have access.");
        }
      });
    return () => request.abort();
  }, [caseId, epoch]);
  const update = (field: "findings" | "impression", text: string) => {
    if (!edit) return;
    const next = { ...edit, [field]: text };
    rememberReportEdit(epoch, caseId, next);
    setEdit(next);
  };
  const reload = async () => {
    if (locked.current) return;
    if (
      dirty &&
      !window.confirm("Discard your unsaved changes and load the saved report?")
    )
      return;
    const signal = controller.current?.signal;
    locked.current = true;
    setBusy(true);
    try {
      const report = await getReport(caseId, signal);
      if (signal?.aborted) return;
      const stored = !edit ? readReportEdit(epoch, caseId) : undefined;
      if (!stored) discardReportEdit(caseId);
      setEdit(
        stored && report.state === "Draft"
          ? stored
          : {
              report,
              findings: report.findings,
              impression: report.impression,
            },
      );
      setError("");
    } catch (failure) {
      if (!signal?.aborted) {
        if (
          failure instanceof ApiError &&
          [401, 403, 404].includes(failure.status)
        ) {
          discardReportEdit(caseId);
          setEdit(null);
          setError("This report is unavailable or your authorization changed.");
        } else setError("Could not reload. Your edits remain here.");
      }
    } finally {
      locked.current = false;
      if (!signal?.aborted) setBusy(false);
    }
  };
  const submit = async (finalize: boolean) => {
    if (!edit || !session?.authenticated || locked.current) return;
    if (edit.findings.length > 10000 || edit.impression.length > 10000) {
      setError("Each field must be at most 10,000 UTF-16 code units.");
      return;
    }
    if (
      finalize &&
      (dirty ||
        !edit.findings.trim() ||
        !edit.impression.trim() ||
        edit.report.revision === 0)
    ) {
      setError(
        "Save a draft with nonblank Findings and Impression before finalizing.",
      );
      return;
    }
    if (
      finalize &&
      !window.confirm(
        `Finalize revision ${edit.report.revision}? The reviewed content becomes permanent and cannot be edited.`,
      )
    )
      return;
    const signal = controller.current?.signal;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      const report = finalize
        ? await finalizeReport(
            caseId,
            edit.report.revision,
            session.antiforgeryToken,
            signal,
          )
        : await saveReport(
            caseId,
            edit.report.revision,
            edit.findings,
            edit.impression,
            session.antiforgeryToken,
            signal,
          );
      if (signal?.aborted) return;
      const next = {
        report,
        findings: report.findings,
        impression: report.impression,
      };
      discardReportEdit(caseId);
      setEdit(next);
    } catch (failure) {
      if (signal?.aborted) return;
      if (
        failure instanceof ApiError &&
        [401, 403, 404].includes(failure.status) &&
        failure.code !== "csrf-rejected"
      ) {
        discardReportEdit(caseId);
        setEdit(null);
        setError("This report is unavailable or your authorization changed.");
      } else
        setError(
          failure instanceof ApiError && failure.code === "csrf-rejected"
            ? "Session security verification failed. Your edits remain here. Recheck session, then retry."
            : failure instanceof ApiError && [409, 412].includes(failure.status)
              ? "The report changed or was finalized. Your edits remain here. Reload the saved report to reconcile; no changes were overwritten."
              : failure instanceof ApiError &&
                  failure.status >= 400 &&
                  failure.status < 500
                ? "The request was rejected. Your edits remain here. Check the required fields and recheck your session before saving again."
                : "The saved outcome is unknown because confirmation was interrupted. Your edits remain here. Reload the saved report to check its revision before saving or finalizing again; reloading asks before discarding your edits.",
        );
    } finally {
      locked.current = false;
      if (!signal?.aborted) setBusy(false);
    }
  };
  return (
    <section
      className={
        edit?.report.state === "Final" ? "final-report" : "report-editor"
      }
    >
      <nav className="no-print" aria-label="Report navigation">
        <Link
          to={
            canEdit ? `/cases/${encodeURIComponent(caseId)}` : "/clinic-cases"
          }
        >
          {canEdit ? "Back to case" : "Back to clinic cases"}
        </Link>
        {canEdit && !import.meta.env.DEV && (
          <a href={`/images?case=${encodeURIComponent(caseId)}`}>Open images</a>
        )}
      </nav>
      <h1>
        {edit?.report.state === "Final" ? "Finalized report" : "Case report"}
      </h1>
      <p>
        <strong>DEMO — Fictional report. Not for diagnostic use.</strong>
      </p>
      <p>Case reference: {caseId}</p>
      {error && <p role="alert">{error}</p>}
      {error && edit && (
        <button type="button" onClick={() => void refresh()}>
          Recheck session
        </button>
      )}
      {!edit && !error && <p role="status">Loading report…</p>}
      {!edit && error && (
        <button type="button" disabled={busy} onClick={() => void reload()}>
          Retry loading report
        </button>
      )}
      {edit &&
        (edit.report.state === "Final" ? (
          <>
            <dl>
              <dt>Author</dt>
              <dd>{edit.report.authorSubjectId}</dd>
              <dt>Finalized at</dt>
              <dd>{edit.report.finalizedAt}</dd>
              <dt>Revision</dt>
              <dd>{edit.report.revision}</dd>
            </dl>
            <h2>Findings</h2>
            <p className="report-text">{edit.report.findings}</p>
            <h2>Impression</h2>
            <p className="report-text">{edit.report.impression}</p>
            <button
              className="no-print"
              type="button"
              onClick={() => window.print()}
            >
              Print / Save as PDF
            </button>
          </>
        ) : canEdit ? (
          <>
            <p role="status">
              {busy
                ? "Saving…"
                : dirty
                  ? "Unsaved changes"
                  : edit.report.revision
                    ? `Saved draft · revision ${edit.report.revision}`
                    : "No saved draft"}
            </p>
            <p id="report-limit">
              Plain text only. Each field: at most 10,000 UTF-16 code units.
              Both fields are required to finalize.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit(false);
              }}
            >
              <label htmlFor="findings">Findings</label>
              <textarea
                id="findings"
                aria-describedby="report-limit"
                rows={10}
                value={edit.findings}
                disabled={busy}
                onChange={(event) => update("findings", event.target.value)}
              />
              <label htmlFor="impression">Impression</label>
              <textarea
                id="impression"
                aria-describedby="report-limit"
                rows={6}
                value={edit.impression}
                disabled={busy}
                onChange={(event) => update("impression", event.target.value)}
              />
              <button disabled={busy} type="submit">
                Save draft
              </button>
              <button
                disabled={busy || dirty || edit.report.revision === 0}
                type="button"
                onClick={() => void submit(true)}
              >
                Finalize report
              </button>
              <button
                disabled={busy}
                type="button"
                onClick={() => void reload()}
              >
                Reload saved report
              </button>
            </form>
          </>
        ) : (
          <p role="alert">
            Only finalized reports are available to the clinic.
          </p>
        ))}
    </section>
  );
}

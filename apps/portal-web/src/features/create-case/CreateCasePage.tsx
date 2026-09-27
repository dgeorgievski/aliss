import { Link } from "react-router-dom";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  createCase,
  getDemoStudies,
  type CaseItem,
  type DemoStudy,
} from "../../api/client";
import { useAuth } from "../../auth/AuthContext";

export function CreateCasePage() {
  const { session } = useAuth();
  const [selected, setSelected] = useState("");
  const [studies, setStudies] = useState<DemoStudy[]>([]);
  const [loading, setLoading] = useState(true);
  const [created, setCreated] = useState<CaseItem | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void getDemoStudies(controller.signal)
      .then(({ items }) => {
        if (!controller.signal.aborted) setStudies(items);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Demo studies could not be loaded. Try reloading this page.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!session?.authenticated || !selected || locked.current) return;
    locked.current = true;
    const signal = request.current?.signal;
    setError("");
    setCreated(null);
    setBusy(true);
    try {
      const result = await createCase(
        selected,
        session.antiforgeryToken,
        signal,
      );
      if (signal?.aborted) return;
      setCreated(result);
      setStudies((items) =>
        items.filter((item) => item.demoStudyId !== selected),
      );
      setSelected("");
    } catch (reason) {
      if (signal?.aborted) return;
      setError(
        reason instanceof ApiError && reason.code === "duplicate-case"
          ? "A case already uses that demo study. Check Clinic cases for its saved state before selecting another study."
          : reason instanceof ApiError && reason.code === "demo-study-not-found"
            ? "That demo study is no longer available. Reload this page."
            : reason instanceof ApiError &&
                reason.status >= 400 &&
                reason.status < 500
              ? "The request was rejected. Recheck your session and available studies before trying again."
              : "Case creation could not be confirmed. Check Clinic cases before trying again; the request may already have succeeded.",
      );
    } finally {
      locked.current = false;
      if (!signal?.aborted) setBusy(false);
    }
  };
  return (
    <section>
      <h1>Create case</h1>
      {loading && <p role="status">Loading demo studies…</p>}
      {!loading && !error && studies.length === 0 && (
        <p>
          No unused studies are available.{" "}
          <Link to="/upload">Upload a study</Link> to begin, or check Clinic
          cases for an existing case.
        </p>
      )}
      <form
        onSubmit={submit}
        aria-describedby={error ? "create-error" : undefined}
      >
        <label htmlFor="demo-study">Demo study</label>
        <select
          id="demo-study"
          name="demoStudyId"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
          required
          disabled={loading || busy}
        >
          <option value="">Select a demo study</option>
          {studies.map((study) => (
            <option key={study.demoStudyId} value={study.demoStudyId}>
              {study.label}
            </option>
          ))}
        </select>
        <button disabled={busy || loading || !selected} type="submit">
          {busy ? "Creating…" : "Create case"}
        </button>
      </form>
      {error && (
        <p id="create-error" role="alert">
          {error}
        </p>
      )}
      <p>
        <Link to="/clinic-cases">Back to clinic cases</Link>
      </p>
      {created && (
        <p role="status">
          Case created. Reference: {created.caseId}. A Dispatcher can now assign
          it.
        </p>
      )}
    </section>
  );
}

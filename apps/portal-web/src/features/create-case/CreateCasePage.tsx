import { useEffect, useState, type FormEvent } from "react";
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
  useEffect(() => {
    const controller = new AbortController();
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
    if (!session?.authenticated || !selected || busy) return;
    setError("");
    setCreated(null);
    setBusy(true);
    try {
      setCreated(await createCase(selected, session.antiforgeryToken));
      setStudies((items) =>
        items.filter((item) => item.demoStudyId !== selected),
      );
      setSelected("");
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.code === "duplicate-case"
          ? "A case already uses that demo study. Select another study."
          : reason instanceof ApiError && reason.code === "demo-study-not-found"
            ? "That demo study is no longer available. Reload this page."
            : "The case could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h1>Create a synthetic case</h1>
      {loading && <p role="status">Loading demo studies…</p>}
      {!loading && !error && studies.length === 0 && (
        <p>
          No demo studies are available. Seed the demo studies using the
          documented startup commands.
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
          <option value="">Select a synthetic study</option>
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
      {created && (
        <p role="status">Case created. Reference: {created.caseId}</p>
      )}
    </section>
  );
}

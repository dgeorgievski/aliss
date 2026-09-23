import { useState, type FormEvent } from "react";
import { ApiError, createCase, type CaseItem } from "../../api/client";
import { useAuth } from "../../auth/AuthContext";

export function CreateCasePage() {
  const { session } = useAuth();
  const [uid, setUid] = useState("");
  const [created, setCreated] = useState<CaseItem | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setCreated(null);
    setBusy(true);
    try {
      if (session?.authenticated)
        setCreated(await createCase(uid, session.antiforgeryToken));
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.code === "duplicate-case"
          ? "A case already uses that synthetic Study UID."
          : reason instanceof ApiError && reason.code === "invalid-study-uid"
            ? "Enter a valid numeric dot-separated synthetic Study UID."
            : "The case could not be created.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h1>Create a synthetic case</h1>
      <form
        onSubmit={submit}
        aria-describedby={error ? "create-error" : undefined}
      >
        <label htmlFor="study-uid">Synthetic Study UID</label>
        <input
          id="study-uid"
          name="studyUid"
          value={uid}
          onChange={(event) => setUid(event.target.value)}
          required
          maxLength={64}
          autoComplete="off"
        />
        <button disabled={busy} type="submit">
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

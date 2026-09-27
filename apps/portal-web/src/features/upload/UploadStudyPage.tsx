import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  beginUpload,
  createCase,
  getUpload,
  uploadFiles,
  type CaseItem,
  type Upload,
} from "../../api/client";
import { useAuth } from "../../auth/AuthContext";

export function validateSelection(files: File[]): string {
  if (!files.length) return "Select at least one DICOM file.";
  if (files.length > 16) return "Select no more than 16 files from one study.";
  if (files.some((file) => file.size === 0))
    return "Empty files cannot be uploaded. Select the complete batch again.";
  if (files.some((file) => file.size > 12 * 1024 * 1024))
    return "Each file must be 12 MiB or smaller.";
  if (files.reduce((total, file) => total + file.size, 0) > 64 * 1024 * 1024)
    return "The selected batch must be 64 MiB or smaller.";
  return "";
}

function uploadError(reason: unknown): string {
  const code = reason instanceof ApiError ? reason.code : "upload-interrupted";
  const messages: Record<string, string> = {
    "invalid-dicom":
      "A file is not a supported DICOM image. No study was published. Select only approved CR/DX images.",
    "unsupported-dicom":
      "An image uses an unsupported format. Select uncompressed, single-frame CR/DX DICOM images.",
    "duplicate-instance":
      "The selection includes the same image more than once. Select each image only once.",
    "inconsistent-metadata":
      "The selected images have inconsistent DICOM information. Select a supported, reviewed study.",
    "mixed-studies":
      "The files belong to different studies. Select files from just one study.",
    "mixed-study":
      "The files belong to different studies. Select files from just one study.",
    "upload-limits":
      "The upload exceeds a limit: 16 files, 12 MiB per file, and 64 MiB total.",
    "duplicate-study":
      "This study is already present or reserved. Use its existing case or original upload; do not change its identifiers.",
    "upload-conflict":
      "These files conflict with an existing upload or study. Retry the original upload with its exact original files.",
    "upload-busy":
      "An upload is still processing. Wait a moment, then retry the same batch.",
    forbidden:
      "This account cannot use this upload. Sign in with the Clinic User who started it.",
    "csrf-rejected":
      "Your session could not be verified. Sign in again before uploading.",
    "duplicate-case":
      "A case already exists for this study. No additional case was created.",
  };
  return (
    messages[code] ??
    "The upload or response was interrupted. Retry this exact batch here. If processing already completed, the existing result will be returned."
  );
}

export function UploadStudyPage() {
  const { session } = useAuth();
  const [files, setFiles] = useState<File[]>([]);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [phase, setPhase] = useState("selection");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<CaseItem | null>(null);
  const controller = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const busy = ["uploading", "processing", "creating"].includes(phase);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const select = (next: File[]) => {
    if (locked.current) return;
    setFiles(next);
    setUpload(null);
    setCreated(null);
    setProgress(0);
    setError(validateSelection(next));
    setPhase("selection");
  };
  const start = async () => {
    if (!session?.authenticated || locked.current || validateSelection(files))
      return;
    locked.current = true;
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    setError("");
    setProgress(0);
    setPhase("uploading");
    try {
      const current =
        upload ??
        (await beginUpload(session.antiforgeryToken, operation.signal));
      if (operation.signal.aborted) return;
      setUpload(current);
      let result = await uploadFiles(
        current.uploadId,
        files,
        session.antiforgeryToken,
        operation.signal,
        setProgress,
        () => setPhase("processing"),
      );
      // Normally processing completes in the POST. Bounded status polling also
      // handles a response while another exact retry owns processing.
      for (
        let attempt = 0;
        ["receiving", "processing"].includes(result.status) && attempt < 30;
        attempt++
      ) {
        setPhase("processing");
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        if (operation.signal.aborted) return;
        result = await getUpload(current.uploadId, operation.signal);
      }
      if (operation.signal.aborted) return;
      setUpload(result);
      if (result.status !== "ready")
        throw new ApiError(
          409,
          result.status === "failed" ? "upload-failed" : "upload-busy",
        );
      setPhase("ready");
    } catch (reason) {
      if (!operation.signal.aborted) {
        setError(uploadError(reason));
        setPhase("failed");
      }
    } finally {
      locked.current = false;
    }
  };
  const submitCase = async () => {
    if (
      !session?.authenticated ||
      !upload?.demoStudyId ||
      upload.status !== "ready" ||
      locked.current ||
      created
    )
      return;
    locked.current = true;
    const operation = new AbortController();
    controller.current = operation;
    setError("");
    setPhase("creating");
    try {
      const result = await createCase(
        upload.demoStudyId,
        session.antiforgeryToken,
        operation.signal,
      );
      if (!operation.signal.aborted) {
        setCreated(result);
        setPhase("created");
        setFiles([]);
      }
    } catch (reason) {
      if (!operation.signal.aborted) {
        setError(
          reason instanceof ApiError && reason.code === "duplicate-case"
            ? uploadError(reason)
            : "Case creation could not be confirmed. Check Clinic cases before trying again; the request may already have succeeded.",
        );
        setPhase("ready");
      }
    } finally {
      locked.current = false;
    }
  };
  return (
    <section>
      <h1>Upload study</h1>
      <p>
        Use synthetic or explicitly reviewed de-identified images only. This
        engineering demonstration does not identify or remove patient
        information.
      </p>
      <p>
        One study, up to 16 single-frame CR/DX DICOM files. Uncompressed
        little-endian images only. Maximum 12 MiB per file and 64 MiB per batch.
        ZIP archives and folders are not supported.
      </p>
      <div
        className="upload-drop"
        role="region"
        aria-label="DICOM file drop area"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          select(Array.from(event.dataTransfer.files));
        }}
      >
        <label htmlFor="dicom-files">DICOM files</label>
        <input
          id="dicom-files"
          type="file"
          multiple
          disabled={busy}
          onChange={(event) => select(Array.from(event.target.files ?? []))}
        />
        <p>
          Choose files or drag them here. File content is checked by the server
          before the study becomes available.
        </p>
      </div>
      {files.length > 0 && (
        <p>
          {files.length} file{files.length === 1 ? "" : "s"} selected ·{" "}
          {(
            files.reduce((sum, file) => sum + file.size, 0) /
            1024 /
            1024
          ).toFixed(2)}{" "}
          MiB
        </p>
      )}
      {["selection", "failed"].includes(phase) && (
        <button
          type="button"
          disabled={busy || !!validateSelection(files)}
          onClick={() => void start()}
        >
          {phase === "failed" ? "Retry upload" : "Upload selected files"}
        </button>
      )}
      {phase === "uploading" && (
        <div role="status">
          <label htmlFor="upload-progress">Upload progress: {progress}%</label>
          <progress id="upload-progress" max="100" value={progress} />
        </div>
      )}
      {phase === "processing" && (
        <p role="status">
          Upload received. Validating and importing the complete selected batch…
        </p>
      )}
      {(phase === "ready" || phase === "creating") && (
        <>
          <p role="status">
            Study ready. All selected files were imported. This does not confirm
            that every image from the original examination was selected.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submitCase()}
          >
            {phase === "creating" ? "Creating…" : "Create case"}
          </button>
        </>
      )}
      {created && (
        <p role="status">
          Case created. Reference: {created.caseId}. A Dispatcher can now assign
          it.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <p>
        Keep this page open until completion. An interrupted transfer requires
        the same complete batch again. Changing the selection starts a separate
        upload.
      </p>
      <p>
        <Link to="/clinic-cases">Back to clinic cases</Link>
      </p>
      <p>
        <Link to="/create">Use an available demo study instead</Link>
      </p>
    </section>
  );
}

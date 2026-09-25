# ADR 0003: Publish complete browser upload batches through the private archive

- Status: accepted for scoped implementation; independent final assurance required
- Date: 2026-09-25
- Work item: #25
- Baseline: `5d9613c9b81b920988317a364d734b240f19d2cc`

## Decision

Reuse the portal cookie/CSRF boundary, F# case-api, PostgreSQL, private Orthanc,
`demo_studies`/`demo_instances` catalog, case creation, Dispatcher assignment and
case-scoped OHIF path. Add no service or general archive proxy. The upload result
is an opaque catalog identifier; the browser never supplies a trusted clinic or
study UID. Existing seed tooling remains available, but must not run concurrently
with browser ingestion against the same archive.

Accept DICOM Part 10 CR Image Storage (`1.2.840.10008.5.1.4.1.1.1`) and Digital
X-Ray Image Storage for Presentation (`1.2.840.10008.5.1.4.1.1.1.1`). Support only
Implicit VR Little Endian (`1.2.840.10008.1.2`) and Explicit VR Little Endian
(`1.2.840.10008.1.2.1`), one frame, one sample per pixel, MONOCHROME1 or
MONOCHROME2, unsigned 8/16-bit samples, and internally consistent bit fields and
pixel payload length. Preserve accepted bytes and display metadata. Reject
compressed, multiframe, color, processing-only DX and other SOP classes.

Limits: 1–16 files, 12 MiB per file, 64 MiB aggregate file bytes, 12 MiB pixel
payload per instance; allow only bounded multipart overhead beyond that aggregate.
Enforce actual bytes and file count server-side. One active ingestion operation
per API process, a bounded request/processing deadline (at most 120 seconds),
and a PostgreSQL advisory lock serialize archive mutation across API processes.
The 12 MiB payload cap leaves space below the existing viewer 16 MiB multipart
response bound. Bound helper execution to the processing deadline; stdout contains
controlled JSON only and raw stderr is never logged. Contentious requests return a retryable message rather than unbounded queued uploads.

Validate the entire batch before any archive write: real DICOM metadata, meta/data
SOP agreement, valid Study/Series/SOP UIDs, exactly one study, consistent patient
identity and study fields, unique SOP instances, series consistency and supported
pixel layout. Do not trust extensions/MIME or invoke pixel decoding. Reuse pinned
`pydicom==3.0.1` in a small bounded Python helper within the API container; F# owns
workflow and authorization and never implements a DICOM/pixel parser. The helper
must bound serialized metadata to 1 MiB per batch (depth 8, 4096 elements per
instance, 64 items per sequence), reject malformed input and emit only the minimal validated manifest, with
fixed error categories instead of exceptions, filenames or patient metadata.
Use a private temporary directory and delete input files in success/failure paths;
the API container uses a private 80 MiB `/tmp` tmpfs, cleared on restart.
No startup sweep deletes another process’s transport directories. A failed
manifest is retained for exact retry; no automatic quarantine expiry deletes data.
Document dedicated-volume capacity as an operator responsibility for this POC.

This validates format, not de-identification. Stage 1 still permits only synthetic
or explicitly reviewed de-identified files. Keep that instruction visible in the
upload interface. Do not introduce a de-identification pipeline.

## Lifecycle, ownership and concurrency

Persist an upload with opaque ID, authenticated clinic and creator, lifecycle
`receiving` → `processing` → `ready` or `failed`, timestamps, fixed failure code,
and exact manifest (study/series/SOP identities and SHA-256 per file). Persist
receiving before transfer; status/completion/retry require Clinic User plus the
same clinic and creator. Session/CSRF and expiry checks remain authoritative.
A restarted transfer may resend the complete batch; resumable byte transfer is
not implemented. The UI clears transient upload details on logout/account change.

Browser contract: `POST /bff/uploads` creates an owned receiving record and returns
`{uploadId,status}`; `POST /bff/uploads/{uploadId}/files` accepts the complete
multipart batch, including an exact retry; `GET /bff/uploads/{uploadId}` returns
owned status and `demoStudyId` only when ready. Reuse existing case creation with
that catalog ID. Status remains creator-only; published catalog selection remains
clinic-scoped under existing rules. Guard the legacy raw-UID case creation path
against reserved upload Study UIDs using the same advisory lock (or equivalent
database guard) so it cannot preempt publication/case creation. First upload must
also reject existing cases for that Study UID across clinics, without revealing
which clinic owns it. This narrowly guards the existing legacy path.

Before first archive mutation, under the database advisory lock, reserve the
Study UID, Series UIDs and every SOP UID globally in durable database rows. Check
both existing catalog and Orthanc lookup: any already present, unowned study,
series, or SOP must be rejected, even when its bytes match. This includes legacy
seeded studies. A UID proves neither ownership nor permission. Never allow an
upload to append to an existing published study. Constraints plus the lock,
not a read-then-insert race, arbitrate simultaneous requests.

A repeated batch by its original clinic/creator with the exact same immutable
manifest returns its existing ready result, or retries its failed/quarantined
operation. Repeated SOPs within one selection are rejected. Changed content,
changed membership, cross-clinic ownership, or conflicting identifiers return a
safe conflict without modifying Orthanc. A ready study that already has a case
returns a clear duplicate result; existing unique `(clinic_id,study_uid)` case
creation remains the final guard against concurrent case requests.

Persist the complete reservation/manifest before import and preserve it on crash.
For a failed/interrupted retry, reconcile only its reserved identifiers against
Orthanc, require exact stored byte hashes and parent hierarchy, and send only
missing instances. An unexplained extra instance, ambiguous import result or
hash mismatch leaves the upload failed and unavailable. Never overwrite data.
After every selected instance and exact archive hierarchy have been verified,
atomically write the catalog/hierarchy and mark the upload ready in PostgreSQL.
No case creation or viewer route can use non-ready entries. Recheck the live
session before publication; abandoned processing can safely resume through the
same ownership and manifest checks.

## Failure and disposal

Do not issue archive DELETE during request cleanup. Temporary transport files are
removed, but an uncertain/partial import remains private and reserved to its
original upload. This deliberately chooses safe exact-batch retry over destructive
cleanup: retry reconciles the persisted manifest without duplicates. Restarted
processing is not automatically published. A narrowly scoped operator procedure
may inspect and remove a failed upload only with proof that its exact objects are
owned by that upload, no ready catalog/case references them, and ingestion is
stopped/locked. Never use study-wide deletion or reset shared volumes to recover.
Document retained quarantine as a local POC storage limitation.

Record fixed upload outcomes and case association with opaque internal IDs and
authenticated actor/clinic; no raw DICOM, filenames, patient tags, credentials,
upstream errors or raw UIDs in logs or evidence. Keep Orthanc credentials private.
Migrations are additive, rerunnable and preserve existing catalog and cases.

## Portal and verification

One Clinic User entry offers picker/drop target, count/size, real upload progress,
processing state, actionable failure and explicit Create case after ready. Reuse
existing assignment and OHIF UI. Completion means the selected batch, not proof
that the entire original examination was selected.

Focused verification must cover both reviewed public MONOCHROME1 and synthetic
multiple-instance success; invalid/mixed/unsupported/oversize batches; interruption
and partial-import retry; same/conflicting/concurrent batches; ready-study
immutability; cross-clinic/role/status denials; case uniqueness; unassigned image
metadata/frame denial; and session transition clearing. Preserve #13/#18/#19
unchanged-boundary evidence. Independent QAS and Security assess the implementation.
Chrome only, CI disabled, no blanket regression. Human manual demo remains pending.

Prepare a separate Compose project with distinct volumes for a fresh upload
scenario, using the existing canonical loopback port 8080 after reversibly stopping
the prior stack (preserve its containers and volumes). Keep existing Host/origin
controls. Do not seed the demonstration study into the fresh archive. Preserve original source,
derivative, provenance and attribution; never commit local DICOM or credentials.

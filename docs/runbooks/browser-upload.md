# Browser upload demonstration

Issue #25 uses the existing private Orthanc catalog and case-authorized OHIF
viewer. This is a local engineering demonstration using synthetic images or the
explicitly reviewed public-radiograph derivative only. Format validation is not
de-identification. Reporting is the subsequent [issue #27 demonstration](basic-reporting.md).

## Supported input

- DICOM Part 10 CR Image Storage (`1.2.840.10008.5.1.4.1.1.1`) and DX Image
  Storage for Presentation (`1.2.840.10008.5.1.4.1.1.1.1`).
- Implicit VR Little Endian (`1.2.840.10008.1.2`) or Explicit VR Little Endian
  (`1.2.840.10008.1.2.1`); one frame, MONOCHROME1/2, unsigned 8/16-bit samples.
- One study, 1–16 files, at most 12 MiB per file and 64 MiB total file bytes.
  At most 1 MiB aggregate serialized metadata, nesting depth 8, 4096 elements
  per instance and 64 items per sequence. No compressed, color, multiframe,
  processing-only DX, CT/MRI, ZIP or directory ingestion.

The entire selected batch must pass before archive import. “Complete” means the
selected files, not proof that all images from the original examination were
selected. Files and display metadata are preserved without pixel conversion.

## Fresh local startup

Prerequisites: existing ignored `deploy/local/.env` local credentials,
Docker/Compose, installed Google Chrome, and the previously approved derivative
`.local/public-radiograph/radiograph.dcm`. Keep the original dataset and existing
[attribution/provenance](../../fixtures/xray/public-radiograph/ATTRIBUTION.md).
If the derivative is missing, run `./scripts/prepare-public-radiograph.sh` against
the original checksum-locked source. Do not run its **seed** command for this
demo: the study must first enter the archive through the browser.

The canonical origins remain `http://127.0.0.1:8080` for the portal and
`http://localhost:8080` for Keycloak. Use a separate Compose project to preserve
existing database/archive volumes. Only one stack can occupy port 8080.

From the repository root, stop the currently active project without removing it
(substitute its actual name), then start a new unused project:

```sh
COMPOSE_PROJECT_NAME=local ./scripts/compose-local.sh stop
COMPOSE_PROJECT_NAME=aliss25-demo-20260925 ./scripts/start-local.sh
COMPOSE_PROJECT_NAME=aliss25-demo-20260925 ./scripts/seed-passwords.sh
python3 scripts/imaging/generate.py --output .local/upload-demo/synthetic
```

Do not run `seed-synthetic-study.sh` or `seed-public-radiograph.sh` in the fresh
demo project. The synthetic generator only creates ignored local files; it does
not import them. The API runs migrations without clearing existing records.
Keep CI disabled and use Chrome only under the temporary demo policy.

## Manual Chrome demo

Use the local password stored privately in `deploy/local/.env`; do not copy it
into issues, screenshots or command output. Sign out between identities.

1. Open `http://127.0.0.1:8080` in Chrome. Sign in as `clinic-user-a` and select
   **Upload study**. Pick `.local/public-radiograph/radiograph.dcm`. Confirm one
   file and its size, then **Upload selected files**. Observe upload progress,
   processing and ready status. Keep this tab active during transfer.
2. Select **Create case** only after ready. No Study UID is entered. Keep the
   opaque case reference shown on screen to identify it in the worklist.
3. Sign out and sign in as `dispatcher-a`. Find the reference, choose
   **Synthetic Radiologist A1**, and **Assign**.
4. Sign out and sign in as `radiologist-a-1`. Open that assigned case and
   **Open images**. Dismiss the first-use tour with **Skip all** if present.
   The reviewed MONOCHROME1 chest radiograph should have dark air/background
   and lighter dense structures. This is display verification, not diagnosis.
5. Return to the portal, sign out and sign in as `radiologist-a-2`. The case must
   be absent from assigned work. Revisiting its saved case/image URL must not
   show images. The focused automated check below separately verifies metadata
   and pixel endpoints both deny this identity.
6. Sign out, return as `clinic-user-a`, and drag **only** `phantom-1-1.dcm` and
   `phantom-1-2.dcm` from `.local/upload-demo/synthetic` onto the upload area.
   Upload, create, assign and open as above. Confirm two image thumbnails and
   that switching thumbnails changes the displayed phantom.
7. Sign out. Confirm upload details and images clear. Record the actual Chrome
   version, tester, result and any limitations. Human acceptance remains with
   the owner; this runbook does not accept or close the issue.

## Retries, duplicates and recovery

Uploads belong to their initiating Clinic User and clinic. Status and retry
require both. Published studies may be selected for case creation within their
clinic; only the assigned Radiologist may retrieve their images.

An exact original batch can be retried after interruption. Re-uploading it as
the same user resolves the original upload and catalog instead of importing
duplicates. Changed bytes, membership or ownership conflict. Repeated instances
within one selection fail the whole batch. Concurrent requests serialize or get
a retryable busy response. Repeated case creation creates at most one case;
after an ambiguous response, another attempt reports the existing-case conflict.

Published or seeded studies cannot receive additional instances through upload.
Identifiers are reserved before the first archive write. If import fails, its
partial bytes stay private and unavailable to cases/viewing. An exact-batch retry
checks their hashes and hierarchy before importing missing images. No request
path deletes archive objects. Temporary transport files are removed; private
quarantine may remain and consume local storage when a retry cannot reconcile.
Do not edit UIDs to bypass conflicts or run seed tools concurrently with upload.

To rehearse again without consuming the presentation scenario, stop the rehearsal
project and use another unused project name. Never run `down -v`, delete archive
studies, truncate tables or reset shared volumes as recovery:

```sh
COMPOSE_PROJECT_NAME=aliss25-rehearsal ./scripts/compose-local.sh stop
COMPOSE_PROJECT_NAME=aliss25-demo-20260925 ./scripts/start-local.sh
COMPOSE_PROJECT_NAME=aliss25-demo-20260925 ./scripts/seed-passwords.sh
```

If that demo project has already consumed its studies, choose a new name rather
than deleting its data. To restore the preserved original runtime:

```sh
COMPOSE_PROJECT_NAME=aliss25-demo-20260925 ./scripts/compose-local.sh stop
COMPOSE_PROJECT_NAME=local ./scripts/compose-local.sh start
```

Abandoned quarantine cleanup requires a separately scoped operator decision with
proof of ownership and no published references; no destructive cleanup is needed
for this demo. Existing containers and named volumes remain intact.

## Focused verification

Use a dedicated rehearsal project, never the reserved fresh presentation project.
These checks require the local Node dependencies, Python 3 and Chrome:

```sh
python3 scripts/imaging/prepare_upload_checks.py
ALISS_PUBLIC_RADIOGRAPH_SMOKE=1 ./scripts/verify-imaging-browser.sh e2e/upload-study.spec.ts --workers=1
```

For the isolated interruption/publication-fault checks, explicitly select the
rehearsal or QAS project (the test refuses other project names):

```sh
COMPOSE_PROJECT_NAME=aliss25-rehearsal ALISS_UPLOAD_FAULT_CHECK=1 ALISS_PUBLIC_RADIOGRAPH_SMOKE=1 ./scripts/verify-imaging-browser.sh e2e/upload-study.spec.ts --workers=1
```

The publication check temporarily rejects the ready audit event in that isolated
database, verifies withheld publication and retained claims/bytes, removes the
trigger in `finally`, and retries. If its process is killed before cleanup, remove
only that named test trigger/function in the rehearsal project before retrying:

```sh
COMPOSE_PROJECT_NAME=aliss25-rehearsal ./scripts/compose-local.sh exec -T postgres psql -U aliss_app -d aliss -v ON_ERROR_STOP=1 -c 'drop trigger if exists aliss25_reject_ready on upload_events; drop function if exists aliss25_reject_ready();'
```

The synthetic check generator writes fresh mathematical phantoms and checksums
under ignored `.local/upload-checks`; no patient-derived data is generated.
The explicit public check uses only the existing approved derivative and compares
MONOCHROME1 screen polarity with the authorized original pixel response.
The public test consumes its fresh-case scenario; use a new project for another
full run. No traces, screenshots, videos, DICOM binaries or credentials belong
in Git. Retain unchanged #13/#18/#19 evidence; broader regression and other
browsers remain deferred until the initial external-demo policy is revisited.

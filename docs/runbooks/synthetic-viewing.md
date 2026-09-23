# View a seeded synthetic study

This local engineering workflow uses generated CR geometric phantoms only.
It makes no diagnostic-fidelity, clinical, or production-readiness claim.

## Requirements and startup

Use Apple Silicon macOS, an ARM64 Docker engine, Docker Compose v2, shell,
OpenSSL, `curl` and `jq`. Startup and seeding require no host .NET, Node or
Python runtime: image generation, database migrations and application builds
run in containers. Browser test development may use the repository's existing
Node tooling. `scripts/compose-local.sh` selects the Compose v2 plugin or the
standalone `docker-compose` executable supported on the development host.

Copy `deploy/local/.env.example` to ignored `deploy/local/.env` and set nonempty
local database, Keycloak administrator and demo passwords. Preserve the database
password when using an existing named database volume. Do not commit this file.

```sh
./scripts/start-local.sh
./scripts/seed-passwords.sh
./scripts/seed-synthetic-study.sh
```

Startup generates missing random browser, cursor and archive secrets without
printing them, and sets the environment file mode to `0600`. Leave generated
keys absent in a new `.env`; do not add blank placeholders. Migration `003`
adds the catalog and image-access decision table after the existing migrations.
Startup does not import images or reset existing cases.

The seed command imports exactly two synthetic studies, two series and four
single-frame instances, then publishes two clinic-scoped ready catalog entries.
The generator and manifest are in [fixtures/xray/synthetic](../../fixtures/xray/synthetic/README.md).
It verifies file SHA-256, expected metadata, no private tags, and exact stored
hierarchy before publishing. Repeat the same command to verify idempotence;
instance counts stay unchanged. Existing `(clinic, study)` case uniqueness
remains intact, so repeat case creation produces the existing duplicate conflict.

If seeding fails, stop and investigate the fixed error: never execute an older
SQL artifact manually. Retry after correcting the cause; partial initial imports
are safe to complete because SOP identifiers and bytes are deterministic. A
failed reseed does not revoke an earlier valid published catalog. If someone
manually corrupts/removes archive data, retrieval can fail until the controlled
seed is restored; the catalog does not itself prove current archive availability.

Only `http://127.0.0.1:8080` is the portal origin. The archive and its REST,
DICOMweb and disabled DIMSE interface are not published. Do not expose Orthanc
ports or configure OHIF with archive credentials to troubleshoot rendering.

## Demonstration

1. Sign in as `clinic-user-a`, select the available synthetic demo study, and
   create a case. The application resolves its DICOM UID from verified metadata;
   the user selects an opaque catalog item.
2. Sign out. Sign in as `dispatcher-a` and assign that case to
   `radiologist-a-1` from the eligible same-clinic list.
3. Sign out. Sign in as `radiologist-a-1`, open the assigned case, and select
   **Open images**. On first visit select **Skip all** to dismiss OHIF’s optional
   onboarding tour; its overlay otherwise intercepts viewer interaction. OHIF should display the geometric phantom and two images,
   with orientation information and working image navigation, zoom, pan and
   window/level. CR/DX images are separate OHIF display sets: double-click each
   thumbnail in the study panel to navigate between the two images. Select Zoom,
   Pan or Window/Level and drag in the viewport to observe the image change.
4. Sign out while viewing. Protected content must disappear. Sign in as
   `radiologist-a-2` and confirm that the other reader cannot retrieve the study.
   Cross-clinic identities must likewise have no access.

The phantom has a ramp, circular ring and asymmetric rectangles. It is not an
anatomical X-ray or an image-fidelity certification fixture. Study, series and
instance IDs are distinct from Aliss case IDs. Do not copy patient data into
any field, fixture, screenshot or test artifact.

## Focused verification

```sh
./scripts/compose-local.sh run --rm --no-deps seed-imaging \
  python /workspace/scripts/imaging/test_seed.py
./scripts/seed-synthetic-study.sh
./scripts/verify-local-topology.sh
./scripts/verify-imaging-browser.sh
# Separate real 15-minute fixed-expiry check (no restarts during execution):
./scripts/verify-imaging-browser.sh e2e/imaging-expiry.spec.ts --workers=3
```

The first command covers deterministic bytes, expected tags, private-tag and
identifier rejection, repeated seed, checksum/stored-content/hierarchy mismatch,
and successful retry. The live seed independently checks stored bytes and
counts; unit fake-archive results are not substituted for it.

Run the issue's focused automated viewer suite on Chromium, Firefox and WebKit,
including actual pixels and direct metadata/frame denials. Follow
[Stage 1 browser testing](stage-1-browser-testing.md) for retained evidence.
Record native Safari separately: macOS/Safari versions, implementation commit,
startup configuration, successful viewing/two-image navigation by double-clicking each thumbnail, zoom/pan/window
level and logout clearing. WebKit does not establish a Safari pass. Do not
request safaridriver activation or host permission changes for this smoke.

Retain sanitized result summaries; no raw HAR, protocol traces, credentials,
DICOM URLs or protected screenshots in issues. Verify audit decisions and safe
service logs as part of the API/security checks; successful rendering alone does
not prove authorization. The default Compose origin is the primary demo target.

## Safe shutdown and deliberate reset

```sh
./scripts/compose-local.sh down
```

Normal shutdown preserves PostgreSQL case/audit/catalog data, the synthetic
archive and the seed output volume. Restart and rerun the controlled seed when
needed. No destructive reset is required for repeat demonstrations or seeding.

A deliberate full local reset is a separate human decision: stop the stack,
review/export any engineering evidence that must be retained, and explicitly
confirm deletion of *all* local Compose data, including predecessor cases and
audits. Only after that decision, `./scripts/compose-local.sh down --volumes`
removes the database, archive and seed volumes together; startup, password seed
and synthetic seed must then all be repeated. Never remove only one data volume
or silently reset predecessor data to obtain a passing test. No secure-erasure
claim is made for Docker volume deletion.

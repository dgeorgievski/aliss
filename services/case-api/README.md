# Case workflow Stage 1 POC

This is a local synthetic-data workflow API. It intentionally excludes DICOM, Orthanc, OHIF, upload, reporting, deletion, and reassignment.

The local Keycloak access token requires exactly one `clinic` and one `role`: `clinic-user`, `dispatcher`, `radiologist`, or `administrator`. The immutable `sub` is the authorization key. `administrator` cannot assign cases. The only transition is `AwaitingAssignment -> Assigned`.

`POST /api/cases` accepts a synthetic DICOM UID. The bearer-only `/api/*`
routes and cookie-only `/bff/*` routes expose the same role-scoped workflow.
Dispatcher and radiologist discovery is bounded and cursor-paginated; the BFF
requires exact-origin antiforgery validation for mutations. Assignment requires
`If-Match: "version"` and an eligible immutable subject ID, returns `204`, and
supplies the new ETag. Case detail is assigned-radiologist-only. Cross-clinic
and nonexistent case IDs return the same generic 404 response. The UID is
neither a route nor an authorization value and is omitted from logs and audit
rows.

Two concurrent assignment attempts using the same current ETag produce one
`204` winner and one `409` invalid-transition response after the winner commits.
`412` is reserved for a stale ETag while the case remains assignable. This is
the accepted Stage 1 concurrency contract.

Case create and assignment each commit their success audit event in the same PostgreSQL transaction. `(clinic_id, study_uid)` is unique. PostgreSQL conditions assignment on clinic, case ID, state, and version.

## Build, test, and run with the .NET CLI

Install the .NET 10 SDK, then run these commands from the repository root.

Build the API and its tests:

```text
dotnet build services/case-api/Aliss.CaseApi.slnx
```

Run the service-local test suite (this also restores and builds by default):

```text
dotnet test services/case-api/Aliss.CaseApi.slnx
```

The API fails closed unless the reviewed Development-only browser origins,
injected secrets, PostgreSQL, and Keycloak endpoints are present. Use the
supported Compose runbook rather than launching this service in isolation.

## Apple Silicon local runbook

Docker Desktop on Apple Silicon macOS is the supported runtime. Copy
`deploy/local/.env.example` to untracked `deploy/local/.env` and set all four
local credentials, then run `./scripts/ensure-local-browser-secrets.sh` to
create the two browser-only secrets without printing them.

```text
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d
./scripts/seed-passwords.sh
./scripts/smoke.sh
./scripts/verify-browser-security.sh
./scripts/verify-case-workflow.sh
./scripts/scan-local-logs.sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down -v  # removes only the named POC volume
```

Pull requests targeting `master` run the stable
`Case workflow production-path regression` check. It executes the unit tests and
the same Compose verifier with disposable credentials and an isolated Compose
project. A passing Linux CI run does not establish macOS or ARM64 compatibility.

Only the shared portal edge on `127.0.0.1:8080` binds to the host. It routes the
exact `127.0.0.1:8080` portal and `localhost:8080` Keycloak authorities. The API,
Keycloak, and PostgreSQL have no host ports.
Never enter real or unknown data, credentials, or tokens in source, logs, or
evidence.

### Synthetic imaging boundary (issue #18)

The browser uses its existing `PortalCookie` session for imaging. Bearer tokens
and arbitrary legacy UID-based cases confer no archive access. Each image request
rechecks assigned state, actor, clinic, ready catalog association, and the complete
requested study/series/instance hierarchy in PostgreSQL. `/bff/cases/{caseId}/images`
returns the authorized Study UID for launch. `/bff/demo-studies` returns only ready,
available catalog IDs/labels for the Clinic User's clinic; `POST /bff/cases` resolves
`demoStudyId` transactionally instead of trusting a submitted UID. The existing
clinic/Study UID unique constraint handles duplicate and concurrent creation.

Only these DICOMweb requests are supported below `/bff/cases/{caseId}/dicom-web`:

- `GET studies/{study}/metadata`.
- `GET studies/{study}/series/{series}/instances/{instance}/frames/1`.
- `GET studies?limit=101&offset=0&fuzzymatching=false&includefield=00081030,00080060&StudyInstanceUID={study}`.

The last request is the exact lookup observed in OHIF. All five parameters must
appear once with these values and the authorized UID. It returns one study
summary derived from verified metadata; it never forwards archive search. The
summary omits PatientID so OHIF does not initiate related-patient discovery.
Missing UID, duplicate/extra parameters, patient searches, full instances, bulk
data, uploads and other archive operations remain unsupported.

The adapter only contacts the fixed private `http://orthanc:8042` origin. It
supplies server-only credentials and fixed Accept headers, disables redirects and
cookies, checks content type, and bounds actual response bytes (2 MiB metadata,
16 MiB frame multipart), upstream time (10 seconds), and total retrieval work
(12 seconds). Eight slots remain reserved through actual response transmission,
including failure/cancellation. Pixel bytes are buffered without parsing to permit
live ticket-revocation checks before release. Buffering may temporarily require
approximately twice the byte limit per request plus metadata objects; this is a
local two-instance synthetic slice, not a general large-study streaming design.
Metadata must match the exact seeded hierarchy and has URI-valued fields and
bulk-data references removed recursively. Fixed-expiry session lookup does not
renew ticket lifetime.

`image_access_decisions` records authorization decisions, not completed viewing.
Authenticated launch/metadata/frame allows and denials are audited before bytes
are released; denials never store the requested case association. Audit failure
blocks allowed retrieval and emits only the fixed operational signal
`image-audit-unavailable` plus a bounded metric counter. Anonymous/malformed image
requests use an aggregate counter rather than database rows. Static unsupported
routes do not access the archive. No raw URL, UID, tag, credential, or pixel value
is included in these decision records or error signals.

The Dockerfile pins SDK 10.0.401 and ASP.NET runtime 10.0.12 by digest. The previous
10.0.203/10.0.7 ARM64 build failed with SIGILL on this Colima/M4 environment; the
pinned patch completed native ARM64 restore, build and tests. This is a container
compatibility correction; it does not change host SDK settings. The corresponding
upstream runtime issue is <https://github.com/dotnet/runtime/issues/122608>.

Targeted live regressions live under root `tests/security/`, because they cross
browser, API, identity, database and archive boundaries. With the local environment
loaded, set `ALISS_IMAGING_CASE` to the first fixture's assigned case and run
`node tests/security/imaging-api.mjs`. It produces sanitized counts only and
preserves existing synthetic data. `imaging-audit-failure.mjs` is a separate,
exclusive-window check: it holds a seven-second transactional audit-table lock,
verifies fail-closed behavior, automatically rolls back, and verifies recovery.
Do not run that fault injection concurrently with browser evidence collection.
`python3 tests/security/imaging-privacy.py <retained-log>...` scans exact fixture
identifiers and configured secrets in service logs and supplied test evidence
without printing their values. The operational probes use `scripts/compose-local.sh`, which selects either the
Docker Compose plugin or standalone Compose v2.

`node tests/security/imaging-upstream-boundary.mjs` provides a quiet-window
observation for denied requests: it reads the private archive's network receive
counter using Docker exec, verifies that denied requests do not change it, and
checks that authorized metadata/frame requests do increase it. It does not enable
request logging or capture packets. Unrelated archive traffic makes the check
inconclusive, so coordinate it with other browser tests.

`node tests/security/imaging-faults.mjs --exclusive-fault-window` is a separately
coordinated fault check. It temporarily marks the fixture catalog not ready,
substitutes one catalog membership, and stops/starts Orthanc. It verifies denials
and recovery, restores SQL state in `finally`, and preserves archive data/volumes.
Run only after other imaging tests finish; these deliberate failures would
otherwise invalidate their evidence.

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

# Case workflow Stage 1 POC

This is a local synthetic-data workflow API. It intentionally excludes DICOM, Orthanc, OHIF, upload, reporting, deletion, and reassignment.

The local Keycloak access token requires exactly one `clinic` and one `role`: `clinic-user`, `dispatcher`, `radiologist`, or `administrator`. The immutable `sub` is the authorization key. `administrator` cannot assign cases. The only transition is `AwaitingAssignment -> Assigned`.

`POST /api/cases` accepts a synthetic DICOM UID. `GET /api/cases?state=awaiting-assignment` is Dispatcher-only and omits the UID. `PUT /api/cases/{id}/assignment` requires `If-Match: "version"` and an eligible immutable subject ID (for example `10000000-0000-0000-0000-000000000001`), returns `204`, and supplies the new ETag. `GET /api/cases/{id}` is assigned-radiologist-only. Cross-clinic and nonexistent case IDs return the same generic 404 response. The UID is neither a route nor an authorization value and is omitted from logs and audit rows.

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

Start the API directly with Kestrel:

```text
dotnet run --project services/case-api/src/Aliss.CaseApi/Aliss.CaseApi.fsproj -- --urls http://127.0.0.1:8080
```

In another terminal, verify that it is listening:

```text
curl http://127.0.0.1:8080/health/live
```

The health endpoints can run without external services. The default PostgreSQL
and Keycloak hostnames are for the Docker Compose network, so authenticated
workflow requests require compatible connection and OIDC settings. Use the
supported local runbook below for the complete local stack.

## Apple Silicon local runbook

Docker Desktop on Apple Silicon macOS is the supported runtime. Copy
`deploy/local/.env.example` to untracked `deploy/local/.env` and set all four
local credentials.

```text
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d
./scripts/seed-passwords.sh
./scripts/smoke.sh
./scripts/verify-case-workflow.sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down -v  # removes only the named POC volume
```

Pull requests targeting `master` run the stable
`Case workflow production-path regression` check. It executes the unit tests and
the same Compose verifier with disposable credentials and an isolated Compose
project. A passing Linux CI run does not establish macOS or ARM64 compatibility.

Only API and Keycloak bind to loopback. PostgreSQL has no host port. Never enter real or unknown data, credentials, or tokens in source, logs, or evidence.

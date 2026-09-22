# Local synthetic browser workflow

Use only seeded synthetic identities and synthetic Study UIDs. Do not enter
patient information.

## Prerequisites

- Apple Silicon macOS and Docker Desktop with ARM64 containers
- binding support for both `127.0.0.1` and `127.0.0.2`
- .NET 10 SDK, Node 24, npm 11, `jq`, and `curl`
- current Chrome, Firefox, and Safari

Copy `deploy/local/.env.example` to ignored `deploy/local/.env`, set the local
demo credentials, then generate browser-only secrets:

```sh
./scripts/ensure-local-browser-secrets.sh
```

The helper never prints values, sets mode `0600`, and the file remains ignored.

## Start, migrate, and seed

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d
./scripts/seed-passwords.sh
./scripts/smoke.sh
```

The one-shot `migrate` service applies the idempotent ordered migration before
API readiness. Only `127.0.0.1:8080` (portal) and `127.0.0.2:8081` (Keycloak)
are exposed. API and PostgreSQL have no host ports.

## Demonstrate

Open `http://127.0.0.1:8080`, then sign in through Keycloak with one seeded
identity at a time:

1. `clinic-user-a`: create a new synthetic case.
2. `dispatcher-a`: choose the case and an eligible synthetic radiologist.
3. The selected `radiologist-a-1` or `radiologist-a-2`: discover and open detail.
4. `administrator-a`: confirm no workflow and denied direct assignment.
5. Clinic B identities: confirm clinic A data is not discoverable.

Sign out before changing identity. Conflicts refresh authoritative state without
guessing or retrying a version.

## Automated checks

```sh
npm ci --prefix apps/portal-web
make portal-check
make backend-check
npm run test:e2e --prefix apps/portal-web
./scripts/verify-browser-security.sh
./scripts/verify-case-workflow.sh
./scripts/scan-local-logs.sh
```

Playwright covers Chromium, Firefox, and WebKit without traces, screenshots,
videos, or network archives. WebKit is not Safari; record a current Safari smoke
separately.

## Stop and reset

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down --volumes
```

The second command deletes only the Compose-managed named PostgreSQL volume.

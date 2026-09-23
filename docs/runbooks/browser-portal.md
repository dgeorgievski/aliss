# Local synthetic browser workflow

Use only seeded synthetic identities and synthetic Study UIDs. Do not enter
patient information.

## Prerequisites

- Apple Silicon macOS and Docker Desktop with ARM64 containers
- IPv4 loopback access through `127.0.0.1`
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
./scripts/start-local.sh
./scripts/seed-passwords.sh
./scripts/smoke.sh
```

The one-shot `migrate` service applies the idempotent ordered migration before
API readiness. The startup guard verifies a single `127.0.0.1:8080` edge,
`localhost` discovery through peer `127.0.0.1`, the exact public issuer, and no
Keycloak, API, or PostgreSQL host ports. The edge routes only exact raw
authorities `127.0.0.1:8080` (portal) and `localhost:8080` (Keycloak).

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
./scripts/verify-browser-workflow.sh
./scripts/verify-local-topology.sh
./scripts/verify-browser-security.sh
./scripts/verify-case-workflow.sh
./scripts/scan-local-logs.sh
```

Playwright covers Chromium, Firefox, and WebKit without traces, screenshots,
videos, or network archives. WebKit is not Safari; record a current Safari smoke
separately. Browser authentication is a mandatory gate: a `csrf-rejected`
result is a failed check, not a reason to relax Origin or antiforgery controls.

The effective referrer-policy matrix is response-specific. Navigable portal HTML
and every SPA fallback return exactly one `same-origin` policy. Auth redirects,
callbacks, session/BFF/API responses, health, assets, and edge errors return
exactly one `no-referrer` policy. Browser checks must additionally prove that
Keycloak authorization/logout requests receive neither a portal `Referer` nor a
portal cookie.

## Stop and reset

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down --volumes
```

The second command deletes only the Compose-managed named PostgreSQL volume.

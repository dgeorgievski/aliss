# Local synthetic browser workflow

> Temporary: [demo delivery policy](../TEMPORARY-DEMO-POLICY.md). Chrome only;
> manual demo acceptance. The checks below are available diagnostics, not a
> required regression checklist. Run only those needed for the current change.

Use only seeded synthetic identities and synthetic Study UIDs. Do not enter
patient information.

## Prerequisites

- Apple Silicon macOS and Docker Desktop with ARM64 containers
- IPv4 loopback access through `127.0.0.1`
- .NET 10 SDK, Node 24, npm 11, `jq`, and `curl`
- current Google Chrome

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

Playwright uses installed Google Chrome without traces, screenshots,
videos, or network archives. No separate Safari smoke is required.
When checking browser authentication: a `csrf-rejected`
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

The second command deletes all Compose-managed named volumes, including PostgreSQL,
the synthetic archive and seed artifacts. It removes predecessor case/audit data.
Prefer normal `down`; see [synthetic viewing](synthetic-viewing.md) for coordinated reset guidance.

## Retained Vite development profile

Use only one active portal Origin per API process. Stop test runs before switching;
restart the API and use a fresh browser context. The optional Vite process binds
only `127.0.0.1:5173`; it is not another Compose publication. HMR is disabled to
retain strict script CSP; refresh the page manually after source edits.

Image viewing is supported only in the default Compose profile. Vite case detail
shows guidance instead of an Open images action. Switch back to the default
profile using the commands below, then follow [synthetic viewing](synthetic-viewing.md).

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml -f deploy/local/compose.vite.yml up -d --no-deps api
npm run dev --prefix apps/portal-web
# In another terminal, using the existing locally configured synthetic password:
ALISS_PORTAL_ORIGIN=http://127.0.0.1:5173 ./scripts/verify-browser-workflow.sh
# Stop Vite, restore default Origin and use a fresh browser context:
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up -d --no-deps api
```

Both modes require exact original Origin plus antiforgery. Host rewriting at the
proxy does not rewrite Origin. The inactive origin cannot submit authenticated
mutations. Other browser checks are deferred under the temporary demo policy.

## Focused login and lifecycle verification

Use `e2e/login-smoke.spec.ts` on Chrome only when the login path changes. Run
`e2e/auth-negatives.spec.ts` for callback and Origin failures. Real expiry is
`e2e/fixed-expiry.spec.ts --workers=3`; allow the full fixed 15-minute lifetime
under activity, and do not restart the API or saturate state concurrently.
`e2e/infrastructure-lifecycle.spec.ts --workers=1` and
`e2e/state-capacity.spec.ts --workers=1` require
`ALISS_LIFECYCLE_HOOK` set to the absolute repository path of
`scripts/browser-lifecycle-hook.sh`. These disrupt only the existing local
synthetic API/IdP services and must run separately. Do not retain raw browser
protocol dumps, traces, HAR, videos or authenticated screenshots.

Raw Keycloak authentication-event details are suppressed through the specific
`org.keycloak.events` logger category. Other INFO operational logs remain enabled,
as do workflow business audits. `scripts/scan-browser-canaries.py` accepts exact
canaries only through stdin, scans all five nonempty service logs and the nonempty
sanitized test log selected by `ALISS_TEST_LOG`, and emits no values. Use it with
`ALISS_PROTOCOL_LOG_SCANNER` and `e2e/protocol-log-privacy.spec.ts` for successful
protocol and deliberately rejected fake-username checks. Never retain old/new
passwords or matching log lines in evidence. Historical failures remain failures;
record container boundaries when verifying a recreated local test service.

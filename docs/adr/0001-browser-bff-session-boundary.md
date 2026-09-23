# ADR 0001: Browser BFF session and cookie-isolated loopback boundary

- Status: Accepted for Stage 1 engineering POC
- Date: 2026-09-22
- Issue: [#13](https://github.com/dgeorgievski/aliss/issues/13)

## Context

The browser portal must use local Keycloak authentication without exposing
bearer, ID, or refresh tokens to React. The synthetic-only Stage 1 environment
still crosses browser session, CSRF, redirect, tenant, logging, and cache trust
boundaries.

## Decision

The existing case-api is the backend-for-frontend. It owns Authorization Code
with server-side S256 PKCE, the opaque session, antiforgery, and all case
authorization. React receives only a normalized role, random session epoch,
request antiforgery token, and landing route.

The public topology is one edge listener at `127.0.0.1:8080`. It routes only the
exact raw portal authority `127.0.0.1:8080` and Keycloak authority
`localhost:8080`; every other or ambiguous authority fails closed. The public
issuer is `http://localhost:8080/realms/aliss`, while the server-only Keycloak
endpoint is `http://keycloak:8080/realms/aliss`. Distinct URL hosts preserve
portal and Keycloak cookie isolation despite the shared listener. Keycloak,
case-api, and PostgreSQL remain private Compose services. The 15-minute
authentication-ticket store has capacity 128; the five-minute one-use OIDC
challenge store has capacity 64. Neither evicts live entries, and restart
invalidates both.

`/api/*` remains bearer-only. `/auth/*` and `/bff/*` are cookie-only. Unsafe BFF
requests require exact Origin, antiforgery, and content type. Forwarded headers
are not trusted. Runtime assets are local and the edge applies restrictive
browser policy.

Referrer policy is classified by response representation. Navigable portal HTML
and SPA-shell fallbacks use `same-origin` so native login and logout forms retain
the exact tuple Origin required by the BFF. Login/logout responses and redirects,
OIDC callbacks, session/BFF/API JSON, health, assets, and edge errors use
`no-referrer`. The document meta policy matches the HTML response. Neither
`Referer` nor another fetch-metadata header substitutes for exact Origin and the
antiforgery cookie/token pair.

Discovery uses bounded tenant-filtered SQL and integrity-protected cursors scoped
to operation, clinic, subject, and role. Assignment revalidates target eligibility
inside its transaction and uses the exact list version.

## Consequences

- Tokens and workflow state do not enter browser persistent storage.
- Authentication capacity is bounded and can fail closed under local abuse.
- Sessions do not survive API restart or support multiple replicas.
- Non-`Secure` cookies are allowed only for these exact Development loopbacks.
- The edge is an authorization-neutral router: it strips forwarded credentials
  and metadata, rejects portal-cookie names on the Keycloak host, and records
  only response status and byte count.
- TLS, alternate hosts, shared deployment, or replicas require new review.
- Synthetic target subjects remain non-displayed browser option values for this
  local POC; production identity lifecycle remains deferred.

## Rejected alternatives

- Browser-held Code + PKCE tokens expose bearer material to JavaScript.
- Different ports on one host do not isolate cookies.
- Multiple loopback publications are not portable across the supported Colima
  environment; distinct exact URL hosts on one IPv4 listener preserve isolation.
- Wildcards, CORS, forwarded-host redirects, refresh tokens, and silent renewal
  broaden the trust boundary without supporting the accepted outcome.

### Issue #13 login compatibility amendment

Portal document `form-action` permits only self and the exact trusted IdP
`http://localhost:8080`, including native login/logout redirect chains. Script
and connection policy remains same-origin. Interactive authentication uses
`prompt=login`, including when an upstream logout fails and an IdP session remains.
OIDC disables inbound claim mapping and validates literal `sub`, `clinic`, `role`.

Opaque state is implemented at `StateDataFormat`, after the framework finalizes
correlation and PKCE properties. One shared 64-slot, five-minute reservation
store snapshots protected properties exactly once and atomically consumes each
43-character handle. Reservation time bounds expiry; finalization cannot renew
it. Properties bind transaction kind and formatter purpose. Login and logout
callbacks reject cross-kind, missing and invalid state. Logout revokes the local
ticket before capacity checks or upstream operations. No state or ticket survives
API restart. Tickets retain their fixed non-sliding 15-minute lifetime.

The retained Vite profile selects exactly `http://127.0.0.1:5173` as the sole
active Development Origin; default remains exactly `http://127.0.0.1:8080`.
Vite rejects unexpected raw Host and proxies with canonical upstream Host8080,
retaining the original browser Origin unchanged. Redirect URLs derive solely
from validated configuration. Switching profiles requires API restart and fresh
browser contexts because ports do not isolate cookies. Vite disables HMR and
React refresh so its strict script policy needs no inline-script exception;
manual full-page refresh is the supported development loop. No extra Compose
port is published. Accepted Stage 2 deferrals remain unchanged.

The Keycloak `org.keycloak.events` category is disabled at its source because raw
failure-event details can retain an attempted username containing a mistakenly
entered password. INFO operational logs and workflow transactional business audit
remain enabled. Raw authentication-event diagnostics are intentionally unavailable
in this synthetic POC. This narrow privacy correction follows Security review
[5791725522](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5791725522);
it does not disable authentication or account controls. Exact successful-protocol
and deliberately rejected-input canary scans cover nonempty per-service logs.

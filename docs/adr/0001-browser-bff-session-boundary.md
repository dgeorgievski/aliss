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

The public topology is fixed to portal/BFF `http://127.0.0.1:8080` and Keycloak
issuer `http://127.0.0.2:8081/realms/aliss`; the server-only Keycloak endpoint is
`http://keycloak:8080/realms/aliss`. Portal and Keycloak therefore use distinct
cookie hosts. The 15-minute authentication-ticket store has capacity 128; the
five-minute one-use OIDC challenge store has capacity 64. Neither evicts live
entries, and restart invalidates both.

`/api/*` remains bearer-only. `/auth/*` and `/bff/*` are cookie-only. Unsafe BFF
requests require exact Origin, antiforgery, and content type. Forwarded headers
are not trusted. Runtime assets are local and the edge applies restrictive
browser policy.

Discovery uses bounded tenant-filtered SQL and integrity-protected cursors scoped
to operation, clinic, subject, and role. Assignment revalidates target eligibility
inside its transaction and uses the exact list version.

## Consequences

- Tokens and workflow state do not enter browser persistent storage.
- Authentication capacity is bounded and can fail closed under local abuse.
- Sessions do not survive API restart or support multiple replicas.
- Non-`Secure` cookies are allowed only for these exact Development loopbacks.
- TLS, alternate hosts, shared deployment, or replicas require new review.
- Synthetic target subjects remain non-displayed browser option values for this
  local POC; production identity lifecycle remains deferred.

## Rejected alternatives

- Browser-held Code + PKCE tokens expose bearer material to JavaScript.
- Different ports on one host do not isolate cookies.
- Wildcards, CORS, forwarded-host redirects, refresh tokens, and silent renewal
  broaden the trust boundary without supporting the accepted outcome.

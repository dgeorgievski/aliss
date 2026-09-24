# Case-scoped OHIF viewer

Official `ohif/app:v3.12.10`, ARM64 manifest digest
`sha256:3ac8bd60a19d5ce82c50a7267ef3fc99deeef0f8cdfc43346cea1ffdaf87b7ae`.
The source tag resolves to `634c22b04e1c433232a5419f0d43465e33331fae`.
The portal image copies static assets only; the upstream server is not started.
The local HTML removes inline bootstrapping and service-worker registration,
uses the Aliss-only data-source configuration, and requires the guarded wrapper.
Root hashed static assets are required by the release's `/` webpack public path.

`/images?case=<opaque-case-id>` owns the runtime. It checks the browser session
and assigned-case preflight before embedding OHIF. Each DICOMweb request still
passes backend authorization; this wrapper is not an authorization substitute.
Logout/account-change broadcasts, fixed expiry, hidden pages and navigation
destroy the iframe and its displayed pixels. Reopening requires fresh checks.
Direct child entry cannot configure or retrieve a study.

The wrapper retains the earliest server-derived deadline for the observed epoch
using both wall and monotonic clocks, accounting conservatively for request
latency. Focus, pageshow and visibility recovery clear and revalidate; a local
one-second watchdog also detects wall-clock expiry after sleep without requiring
a lifecycle event. It sends no keepalive and cannot renew the server ticket.
JavaScript cannot run while the host/browser is suspended: teardown occurs on
resumption/event processing, not during suspension. Clock rollback cannot extend
the monotonic deadline. Pending preflight is aborted at expiry and stale responses
cannot display or clear a newer viewer generation.

Run `node --test tests/security/viewer-lifecycle.test.mjs` for deterministic
actual-wrapper lifecycle checks (also in `make portal-check` and portal CI).
`npm run test:e2e --prefix apps/portal-web -- e2e/imaging-wrapper-lifecycle.spec.ts --workers=1`
exercises the checked-out wrapper across the three configured browser engines
with synthetic HTTP responses and wall-clock jumps. These are separate from the
real fixed-ticket expiry and native Safari manual checks.

The pinned default 2D mode displays CR/DX instances as separate thumbnails;
double-click a thumbnail to navigate. Window/level, zoom and pan use OHIF's
existing tools. Scoped styling hides unrelated advanced controls. Compressed
upstream JavaScript/CSS must be served with nginx `gzip_static on`: this image's
uncompressed placeholders are empty. See the synthetic-viewing runbook and
ADR 0002 for startup, boundaries, verification and limitations.

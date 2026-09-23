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

The pinned default 2D mode displays CR/DX instances as separate thumbnails;
double-click a thumbnail to navigate. Window/level, zoom and pan use OHIF's
existing tools. Scoped styling hides unrelated advanced controls. Compressed
upstream JavaScript/CSS must be served with nginx `gzip_static on`: this image's
uncompressed placeholders are empty. See the synthetic-viewing runbook and
ADR 0002 for startup, boundaries, verification and limitations.

# ADR 0002: Case-scoped synthetic imaging through the browser session

- Status: implementation candidate; independent assurance pending
- Date: 2026-09-23
- Owners: Aliss engineering

## Context

Issue18 extends the local synthetic case workflow with browser DICOM viewing.
Orthanc's study identifiers are not authorization tokens. The browser must never
receive archive credentials or reach unrestricted archive discovery. Existing
cookie sessions, same-clinic Dispatcher assignment and fixed ticket expiry from
ADR0001 remain the authentication and workflow boundary.

The [recorded feasibility milestone](https://github.com/dgeorgievski/aliss/issues/18#issuecomment-5801882539)
proved actual synthetic OHIF rendering through the authorized application path.
It did not establish acceptance or diagnostic fidelity.

## Decision

Run pinned Orthanc1.13.0/DICOMweb1.24 on a dedicated internal Compose network
shared only with case-api and the synthetic seeder. Publish no archive ports;
disable DIMSE and unused plugins. Retain archive data in a named volume.

Serve official pinned OHIF3.12.10 ARM64 static assets from the portal origin.
Reuse its default Basic Viewer route and established 2D rendering. Precompressed
release bundles require gzip_static; remove service-worker registration and
replace its datasource configuration with exactly one case-scoped BFF root.
Hide advanced toolbar controls for this slice. The brief hidden-basic-mode and
configuration-override experiments did not render frames and were discarded.
No replacement renderer or general proxy is introduced.

A portal-owned wrapper obtains a live Radiologist session with server-derived
remaining fixed lifetime and checks assigned-case image availability. Only then
it creates a same-origin OHIF child document. Destroy that document on logout
initiation, invalidation, identity notification, expiry, pagehide or visibility
loss; revalidate before returning from a visibility/history transition. Expiry
uses the server deadline reduced by request elapsed time and a conservative
margin. Removing the child cancels its requests and destroys its caches/canvas.
Direct child navigation requires the guarded parent. Previously delivered pixels
cannot be recalled from an untrusted client.

Each accepted retrieval independently authenticates the cookie session and
checks Radiologist role, case clinic, Assigned state, assignee subject, ready
catalog binding and exact metadata-derived hierarchy. The case ID and DICOM
identifiers remain separate. Legacy engineering clients may create unbound
UID-based cases; those cases confer no image access.

The observed route contract is GET-only below
`/bff/cases/{caseId}/dicom-web`:

- `studies` requires exactly one authorized StudyInstanceUID plus exactly
  `limit=101`, `offset=0`, `fuzzymatching=false`, and
  `includefield=00081030,00080060`. Derive one study summary from authorized,
  hierarchy-verified metadata; do not forward archive discovery. Omit PatientID
  from this summary to suppress OHIF's optional related-patient search.
- `studies/{study}/metadata`, with no query, verifies the complete instance
  membership and recursively removes URI-valued tags and bulk-data references.
- `studies/{study}/series/{series}/instances/{instance}/frames/1`, with no query,
  requires exact catalog parent-child membership. Single-frame fixtures allow
  only frame1.

Reject other query semantics and identifiers before archive access. Keep a fixed
private upstream origin, redirects and cookies disabled, server-only Basic
credentials and fixed Accept headers. Never forward browser Authorization,
cookies, arbitrary headers, upstream error bodies or upstream locations.

Bound metadata to2MiB and frame responses to16MiB by actual bytes read, with
upstream/request/database timeouts and eight in-flight responses. The bounded
frame bytes are buffered without pixel parsing. Retain the concurrency slot
through response execution/abort, and recheck live ticket epoch before buffered
release. This simple bounded strategy is adequate for the controlled256x256,
16-bit fixtures; larger upload work must revisit memory/streaming limits.

Controlled stdlib Python generates deterministic synthetic CR files and a
checksummed manifest. Seeder validates bytes, tags and exact stored hierarchy
before atomically publishing ready catalog entries in PostgreSQL. Repeated
seeding preserves SOP instance identities and verifies counts; partial failure
publishes nothing. A previously valid catalog is retained on failed reseed,
while retrieval still fails closed if archive contents are missing or differ.
The portal selects an opaque clinic catalog ID; the server binds its actual
metadata-derived Study UID transactionally under existing uniqueness rules.

Store minimal allow/deny image authorization decisions in a separate table.
Record actor/clinic when authenticated, case only when authorized, operation class
and fixed reason; no DICOM identifiers, raw requests, credentials, tags or pixels.
The allow path commits its audit before bytes. Audit failure returns a safe
failure and fixed operational signal. Anonymous/malformed attempts increment a
bounded aggregate counter instead of attaching victim data or amplifying writes.
An allowed decision is not proof that the user finished viewing.

## Consequences

Image access cannot bypass current case authorization through a guessed study,
series or instance. The viewer and future upload slice share a narrow, observable
boundary. All protected successes and errors are no-store. No browser archive
credential, persistent study cache or service-worker image cache is required.
Viewer-only CSP permits required styles, same-origin workers and WebAssembly;
the portal's other routes keep their existing policy. Static OHIF assets do not
constitute authorization.

A new catalog/hierarchy/audit migration and coordinated synthetic seed are
required. Normal shutdown preserves named volumes. Reset is an explicit local
operator decision with documented data-loss scope; no predecessor data is
silently removed. Default Compose on the loopback portal is the primary profile.

Current .NET10 ARM64 container SDK/runtime patch pins replaced the prior image
versions after observed SIGILL failures. This is an imaging feasibility
compatibility correction, with its exact pins and regression/security delta
recorded in evidence; the optional host SDK contract is unchanged.

All image/tool/lifecycle/isolation/privacy behavior requires developer and
independent QAS/Security evidence. WebKit is not native Safari; native Safari
manual smoke remains separately recorded. Existing accepted Stage2 deferrals
remain; no release, regulatory or diagnostic claim follows from this ADR.

## Alternatives considered

- Direct browser Orthanc access/general archive credentials: cannot enforce
  per-case assignee isolation and would widen archive discovery.
- Wildcard reverse proxy or user-selectable DICOMweb servers: unnecessary
  protocol/trust surface; actual OHIF needs only the three routes above.
- New authentication flow or signed image capability: unnecessary for the
  existing same-origin cookie boundary.
- Custom image rendering: duplicates established OHIF functionality and exceeds
  this slice.
- OHIF source monorepo build: feasible acquisition was started, but the official
  immutable ARM64 artifact removed unnecessary build work. Its served configuration
  and release provenance remain explicit; no locally reproduced source-build
  claim is made.

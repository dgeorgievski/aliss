# ADR 0005: Immutable report versions and amendment drafts

- Status: accepted design for issue #31; independent implementation assurance pending
- Date: 2026-10-01
- Predecessor: [ADR 0004](0004-basic-reporting.md)

## Decision

Replace reporting reads/writes with three additive PostgreSQL tables: a case head
with the latest finalized version and monotonically increasing saved revision,
one mutable active draft, and append-only finalized versions. Retain the legacy
`case_reports` source and its Final guard. Old and new reporting writers must
never run concurrently. Reports remain independent of case workflow state.

A first draft has no predecessor or reason. Beginning an amendment requires the
current final version precondition and a nonblank reason of at most 10,000 UTF-16
code units. The reason is fixed at creation. Copy current content to the draft
and advance the head revision; subsequent manual saves advance it again.
The latest final remains visible while the draft is edited. Existing same-clinic,
current-assignee authorization applies to every route before state disclosure;
Clinic Users can read current/history finals but cannot access draft metadata,
text or reason. No roles gain new reporting permissions.

Finalize only the saved revision under the case lock. Insert version 1 or its
consecutive successor with authenticated author and database server timestamp,
update the current pointer, remove the draft and insert an identifier-only audit
event in one transaction. Same-case composite foreign keys protect predecessor
and current-pointer references. Every final content and metadata UPDATE/DELETE
is rejected. A unique finalized revision and audit uniqueness per case/revision
prevent duplicates. After authorization, retrying an already finalized revision
returns that exact version, even while a later amendment draft exists; it cannot
consume that draft or change the current pointer. Responses and print labels must
distinguish historical results from the current final.

## Content integrity format

`aliss-report-content-v1` hashes Findings and Impression only. Encode the ASCII
format identifier, one zero byte, the Findings UTF-8 byte length as unsigned
four-byte big-endian, exact Findings UTF-8 bytes, then the Impression byte length
and exact Impression UTF-8 bytes. UTF-8 has no BOM. Do not trim, normalize Unicode,
convert newlines or serialize JSON. Reject malformed Unicode. SHA-256 is 64
lowercase hexadecimal characters. PostgreSQL uses `convert_to`, `int4send` and
built-in `sha256`; F# must use the identical encoding and independent vectors.
Attribution, time, reason and linkage are immutable metadata outside the hash.
This is neither a signature nor protection against privileged schema changes.

## Migration and recovery

Migration 006 locks legacy reports/audit, creates the model, copies legacy Finals
exactly into version 1 and legacy Drafts into active drafts, validates counts and
values, then records its completion marker, all transactionally. Original authors,
times, revisions and audit rows remain unchanged. Reruns use the marker and never
reimport legacy drafts. Migration 005 must not restore singleton final-audit
uniqueness after this cutover. Compose runs 006 before the API; guarded demo
preflight recognizes its service/mount and checks the three content tables empty
without treating the required migration marker as user data.

Do not roll back by restarting old reporting code after amendments: its retained
source is stale. Recovery requires explicit reconciliation preserving every final;
no destructive automatic down migration is provided.

## Browser and evidence

Default to the latest final, offer authorized history selection separately from
explicit amendment editing, and print only the selected final with its current or
historical label, version, case, author, time, reason and existing fictional demo
label. All draft, reason and selected-history memory follows session clearing and
stale-response defenses; no persistent browser storage or text in logs/audit.
Bound metadata history pages with continuation so older versions remain reachable.

Focused assurance includes preservation and reruns, independent hash vectors,
immutable/FK rejection, stale and concurrent mutations, delayed retries, audit
rollback, denied identities, session revocation and selected-version Chrome print.
Independent QAS/Security and human demo acceptance remain required. No signature,
autosave, cancellation, reason editing, draft-history UI, PDF service, clinical
suitability, compliance or release claim is introduced.

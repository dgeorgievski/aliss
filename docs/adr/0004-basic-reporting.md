# ADR 0004: Case-bound draft revisions and immutable finalized reports

- Status: accepted for scoped implementation; independent assurance pending
- Date: 2026-09-25
- Work item: #27; upload foundation #25 / merged #26

## Decision

Keep one report per case in the existing PostgreSQL/F# boundary, independent of
case status/version. The browser uses cookie-authenticated BFF routes only.
Findings and Impression are plain text, each limited to 10,000 UTF-16 code units
(the .NET and JavaScript string-length convention). Blank drafts are permitted;
finalization requires non-whitespace content in both fields. Request bytes are
also bounded before parsing, including bodies without Content-Length.

Each successful draft save increments the report revision. GET of an absent
report returns an empty Draft at revision zero without creating persistent state.
Mutations require `If-Match: "<revision>"`. Missing, malformed and stale
preconditions fail; the browser does not retry with a guessed newer revision.
Finalization accepts the saved revision and no replacement content, and freezes
that exact revision with authenticated author and server timestamp. Repeating an
authorized finalization for the same revision returns the existing result without
a duplicate lifecycle event. Final content cannot be edited or deleted through
this slice; a database trigger rejects updates/deletes of Final rows. Future
corrections require a new version preserving the original.

Every mutation locks the owning case before reading/writing its report. This
serializes first creation and shares the assignment boundary. Check current
clinic, assigned state and assigned subject under that lock; commit report and
its internal-identifier-only audit event together. Audit failure rolls back the
report change. Recheck session activity after blocking work before commit or
protected response. No report text, credentials or raw payload is logged.

## Access and assignment

| Identity | Discover clinic cases | Read Draft | Save/finalize | Read/print Final |
| --- | --- | --- | --- | --- |
| Assigned same-clinic Radiologist | Existing assigned list | Yes | Yes | Yes |
| Originating Clinic User | Scoped bounded clinic list | No | No | Yes |
| Other/unassigned Radiologist | No new permission | No | No | No |
| Other clinic, Dispatcher, Administrator, anonymous | No report permission | No | No | No |

Dispatcher keeps existing assignment discovery but gains no report rights.
Authorization precedes report-state/revision disclosure. Clinic discovery exposes
only final availability, never draft contents. Existing assignment remains
one-time: Assigned cases cannot be reassigned, with or without reports. No new
reassignment capability is introduced. If privileged administration changes the
assignment outside the supported workflow, subsequent requests honor current
database assignment: former assignee is denied, eligible current assignee may
edit Draft, and Final remains immutable.

## Browser lifecycle and printing

Unsaved edits remain only in session-bound memory, never browser persistent
storage. Temporary masking hides protected DOM and restores memory only after
same-session revalidation. Logout start, invalidation, expiry, anonymous state
and account change purge the memory; stale asynchronous responses cannot refill
it. A recoverable save failure retains authorized edits and cannot indicate a
successful save. Internal navigation and browser unload warn about unsaved edits.

Print the authorized Final representation with ordinary escaped text, case
reference, author identifier, server time, revision and a demo/non-diagnostic
label using Chrome's print dialog. No server PDF service or electronic signature
is introduced. Printed files are user-controlled artifacts outside session
revocation; only approved demonstration data and fictional text are permitted.

## Consequences and verification

The additive migration preserves prior cases/audit rows and runs through the
existing local migration chain. Dedicated Compose projects preserve existing
volumes. Focused verification covers authorization, validation, revision races,
repeat finalization, audit rollback, terminal integrity, memory lifecycle and the
Chrome report journey. Existing upload/OHIF evidence remains applicable. CI stays
disabled and broader/cross-browser regression is deferred under the temporary
demo policy. Independent QAS/Security and a human Chrome demo remain required;
this decision makes no clinical, compliance or release-readiness claim.

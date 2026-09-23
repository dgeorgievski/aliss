# Issue #13: bounded login-remediation resume

## Authorization and starting point

On 2026-09-23 the human accepted the user-space browser testing approach and
requested: "Let's persist this change and then resume the work to address the
identified login failures." This authorizes the bounded remediation workflow
below, including its necessary role handoffs and in-scope correction cycles.
It does not authorize merge, deployment, issue closure, host permission changes,
or movement out of Demo.

Use the local coordinator session holding branch `issue-13-browser-portal`.
The last checkpoint names local, unpushed commit
`fa363df11be2edc94c6a7ed623dc314feb0f9cba`. Inspect actual branch, HEAD, working
tree, and current issue before work; preserve subsequent edits. Do not reset or
replace local implementation with the documentation branch. This document
records authorization and a handoff, not evidence that execution has started.

Read:
- [Developer checkpoint](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5790719188)
- [Coordinator checkpoint](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5790731431)
- [Browser testing decision](../runbooks/stage-1-browser-testing.md)
- Current AGENTS.md, DEVELOPMENT-WORKFLOW.md, assurance-review skill, accepted
  architecture/security decisions, and local portal ADR/runbook.

## Execution

1. Persist the accepted browser-testing decision and bounded authorization on
   issue #13. Reconcile its acceptance criteria and local ADR/runbook with that
   decision. Record the user evidence as reported, without inventing a complete
   authenticated-suite result. Native Safari automation is deferred; manual
   Safari evidence remains distinct.
2. System Architect: inspect the current code and amend only the decisions
   required for CSP redirect compatibility, ASP.NET OIDC state integration and
   event ordering, literal subject/role claim mapping, and retained Vite
   development Host/Origin topology. Reproduce the relevant failures and choose
   the minimum compatible correction. Do not reopen accepted Stage 2 deferrals.
3. Security/Privacy Reviewer: perform focused confirmation of that amendment,
   retaining exact Origin/antiforgery, callback/correlation/nonce/PKCE, bounded
   single-use state expiry/replay controls, server-side sessions, and safe logs.
4. Developer: implement the accepted correction and focused regression tests.
   Prove login succeeds before interpreting downstream lifecycle failures.
   Preserve role/tenant enforcement, synthetic-only loopback scope, and the
   established response-specific referrer policy. Never bypass CSP or disable
   security checks just to make the test pass.
5. Run the documented Compose workflow and applicable portal/backend gates,
   anonymous tests, full authenticated/lifecycle suites across all three
   engines, topology/browser-security/bearer workflow/concurrency/log checks.
   Record exact commit, commands, versions, counts, failures and skipped tests.
   Verify actual timed expiry, restart invalidation, logout/history/account
   switching and multitab behavior as required; do not substitute cookie
   deletion for timed expiry evidence.
6. QAS independently verifies the corrected target and evidence; obtain focused
   post-remediation Security/Privacy verification as required by assurance-review.
   Route ordinary in-scope defects back for correction and independent retest.
7. Coordinate the manual native Safari smoke with the human. Persist all role
   checkpoints before board updates, verify Status and Owner/NextRole, and keep
   AgentWF/Risk consistent. Keep Building during correction; move to Verifying
   only when ready for independent verification, and Demo only after required
   acceptance evidence is complete.

Continue automatically within these bounds. Stop at Demo, an unresolved blocker,
a material scope change, or a decision outside this authorization. Report missing
manual evidence rather than repeatedly attempting safaridriver. Do not merge,
deploy, close the issue, change permissions, or move out of Demo.

## Access boundary

The remote documentation session cannot control the user's separate local Codex
session or its Docker daemon. The local coordinator must pick up this handoff.
No implementation correction, test rerun, issue update, or board transition is
claimed merely by publishing this document.

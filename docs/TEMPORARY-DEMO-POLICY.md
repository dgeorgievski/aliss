# Temporary initial user-demo delivery policy

Status: ACTIVE — authorized by the human owner on 2026-09-25.
Owner: coordinating agent; human owner accepts the demo.
Expiry: immediately after the first demo with potential users/collaborators/investors.
This is a temporary Stage 1 delivery exception, not the permanent quality policy.

## Scope and precedence

Focus on the shortest path to a usable browser upload and basic reporting demo,
one vertical slice at a time. This policy supersedes conflicting browser matrices,
automatic CI requirements and blanket regression gates in repository instructions,
role templates, runbooks and existing issue acceptance text for this demo period.
Keep historical results unchanged; reference this decision in current checkpoints.
It does not expand data-use, deployment, destructive-action or merge authorization.

## Chrome only

Use installed Google Chrome for all browser verification and the human demo.
Playwright uses the chromium engine with channel "chrome"; bundled Chromium alone
is not evidence of Google Chrome. Do not run Firefox, WebKit, Safari or Edge.
Do not request Safari automation permissions or a separate Safari manual smoke.
Backend/unit/static checks are browser-independent and may be used when needed.

## Manual acceptance and minimum verification

A human manual Chrome demo at the end of the cycle is sufficient for demo
acceptance. Automated regression completion and green CI are not acceptance gates
during this exception. Do not automatically run full regression suites locally as
a substitute for paused CI, or rerun long expiry/multi-profile/fault suites without
a concrete change-related reason.

The coordinator must:
- State the smallest observable demo outcome and implement only what it requires.
- Select the minimum verification needed for changed behavior; use a focused
  automated check only to resolve a concrete defect or critical boundary risk.
- Preserve server-side authorization, clinic/case isolation, upload validation,
  source preservation and report integrity. Fix known failures that break the
  demo or these boundaries; do not weaken assertions to obtain a pass.
- Retain valid prior evidence with attribution. Do not repeat specialist reviews
  or checks for unchanged components. Keep required Tier 2 review focused on the
  changed boundary; no expansion into deferred Stage 2 hardening.
- Defer unrelated refactoring, cross-browser fixes, CI repair and comprehensive
  regression to the restoration backlog. Existing Linux Firefox CI failures
  are deferred, not resolved or passed.
- Persist a concise checkpoint: commit, changed behavior, observations, checks
  intentionally deferred under this policy, remaining demo blockers, next owner.
- Stop adding work when the demo outcome works. Use the existing manual Demo
  decision and verified board handoff; only the human accepts or exits Demo.

## CI pause

Both CI definitions are retained as .yml.disabled files under .github/workflows.
There are no active CI workflow files or manual dispatch triggers during the pause.
Do not enable workflows, dispatch regressions or require green CI for this demo.
Already queued/running jobs and workflows on older branches are not cancelled by
a file rename. Reconcile those separately if needed; do not claim they stopped.
This policy becomes repository-default behavior when its PR is merged.

## Restoration immediately after the first external-user demo

The coordinator owns a tracked restoration task at that milestone; do not let
this exception become indefinite:
1. Record the demo outcome and follow-up defects; mark this policy expired.
2. Restore both .github/workflows/*.yml.disabled files to their .yml names.
   Their original pull_request/workflow_dispatch triggers are preserved.
3. Inspect actual Actions results and address the retained Linux Firefox failure
   when restoring that browser; missing CI results are never a pass.
4. Restore the Chromium/Firefox/WebKit matrix and update installation commands,
   direct browser launchers and runbooks together. Record native Safari separately
   when it is again an acceptance target.
5. Run the restored regression baseline and record observed results and failures.
6. Remove temporary precedence notices and update AGENTS.md and workflow guidance.
   A human-approved extension must have an explicit new milestone and rationale.

The retained workflow definitions use Chrome during this temporary configuration;
restore their browser installation step along with the expanded matrix.

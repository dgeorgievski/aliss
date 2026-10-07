# Aliss agent instructions

Aliss is an engineering proof of concept for a browser-based plain X-ray
workflow. Stage 1 uses only synthetic or explicitly approved de-identified CR/DX
studies. It is not a diagnostic product and must not process real patient data.

## Technical boundaries

- React and TypeScript provide the portal.
- OHIF provides browser DICOM viewing; do not build a replacement viewer.
- F# on ASP.NET Core owns workflow and authorization.
- PostgreSQL stores business data; Orthanc supplies local DICOMweb services.
- Keycloak supplies local OIDC; Docker Compose must work on Apple Silicon macOS.
- Keep DICOM pixel parsing and native imaging logic outside the workflow service.

## Repository layout

Aliss is a polyglot monorepo. Place each deployable application or service under
its owning boundary; do not create generic root-level `src/` or service-local
`tests/` trees.

- Place the F# backend under `services/case-api`.
- Keep its projects under `services/case-api/src` and its service-local tests
  under `services/case-api/tests`.
- Treat Domain, Application, Infrastructure, and CaseApi as internal projects of
  the case-api service, not independent services.
- Keep browser and desktop applications under `apps`.
- Use root `tests/` only for cross-component end-to-end, browser, or security
  suites.
- Repository-wide .NET files such as `global.json`, `Directory.Build.props`,
  `Directory.Packages.props`, and `NuGet.config` may remain at the root.
- Update build, Compose, CI, scripts, and documentation when moving a component.

See `docs/REPOSITORY-LAYOUT.md` for the canonical tree and placement rules.

## Select the smallest sufficient workflow

- Use `$prototype-loop` by default for Tier 0 experiments and Tier 1 product
  slices.
- Use `$assurance-review` for Tier 2 changes or whenever the risk tier is
  uncertain.
- Use `$release-readiness` for Tier 3 milestones, shared deployments, or work
  proposed for promotion beyond the engineering POC.

Tier 2 includes authentication, authorization, DICOM access, de-identification,
uploads, persistence, audit records, logs, secrets, network exposure, report
integrity, database migrations, and security-sensitive dependencies.

Tier 3 includes cloud or externally shared deployments, retained medical data,
clinical-pilot candidates, and release claims.

## Command execution and approvals

The coordinating agent and all implementation/review roles must keep routine
repository inspection separate from commands that need broader permissions.

- Run file reads and Git inspection with normal sandbox permissions.
- Run Docker diagnostics as separate commands. Request escalation only when
  the specific command needs access unavailable inside the sandbox, such as the
  local Docker daemon.
- Do not bundle already-permitted commands into an escalated shell chain.
- Use existing task authorization for routine in-scope commands; do not ask the
  user to approve the same work again merely because a new command is needed.
- Keep any requested persistent approval narrow and specific to the operation.
  Do not request broad allowances for shell interpreters, Docker, or arbitrary
  container execution.
- Respect enforced sandbox, approval, and repository controls. If an action is
  denied, do not bypass the denial; report the exact action, reason, and safe
  next step.
- These instructions guide agent behavior. They do not configure automatic
  approval, expand sandbox permissions, authorize unrelated destructive actions,
  or change the existing publication, deployment, and merge gates.

### Local automatic approval review

For local Codex sessions, set the following top-level key in
`~/.codex/config.toml` (before any TOML table headers), preserving other settings.
Update an existing key rather than adding a duplicate:

```toml
approvals_reviewer = "auto_review"
```

Use this with `approval_policy = "on-request"` or an eligible granular approval
policy. Restart Codex after changing the configuration. Eligible approval
requests are reviewed automatically; this does not guarantee approval or
override sandbox restrictions and managed policy.

This is a user-level configuration step, not a repository setting. Merging this
PR does not modify anyone's home-directory configuration.

See the [official auto-review documentation](https://learn.chatgpt.com/docs/sandboxing/auto-review).

## Authorization for bounded workflows

Distinguish preparation from execution. A request to create an issue, draft or
persist a prompt, assign `NextRole` or `Owner`, or update the board authorizes
those artifacts and updates only; it does not start specialist work.

The human may authorize one role or an entire bounded workflow in one request.
Identify the issue, accepted scope, included roles or named workflow, and stopping
point from that request and the active conversation. Clarify only material
ambiguity before execution; do not request authorization again at each handoff.

- Within an authorized workflow, proceed through its included roles and routine
  in-scope correction/reverification cycles without further role approvals.
  Preserve required independent reviews and checkpoint/board ordering.
- Record the authorization scope, its source, and stopping point on the issue
  and carry them in handoffs so another session can continue within the same
  bounds. A checkpoint records authorization; it cannot expand it.
- Pause for material scope changes, unresolved blockers, decisions outside the
  authorized work, or an explicit human stop. Explain the decision needed and
  wait for direction. Routine tool waits and session interruptions do not revoke
  existing authorization; a human pause requires human permission to resume.
- At each role completion, persist the checkpoint, perform and verify board
  updates, and continue if the next action is covered. Otherwise name the next
  action and state that it awaits human authorization.
- Apply the same boundaries to delegated agents and direct role switching.
  Do not perform unauthorized specialist work under the coordinator role.
- Preserve completed work and valid checkpoints; do not rerun completed reviews
  solely because this policy changed.

Workflow authorization does not bypass enforced command controls, authorize
merge, publication, deployment, issue closure, or permission changes, or permit
moving an item out of Demo. Existing gates and accepted Stage 2 deferrals remain
in force.

## Coordinator board ownership

Use `docs/templates/coordinator-checkpoint.md` for coordinator reports. Use its
compact form for routine confirmed handoffs and full form for pause/resume,
material decisions, or workflow completion. Link specialist evidence rather
than duplicating it; distinguish scoped results from overall acceptance.

The coordinating agent owns GitHub Project status updates after each task role
finishes. Use the session's authenticated `gh` CLI to perform the update, not
merely recommend a column to the human. Routine workflow-conforming board updates
are authorized and do not require a separate confirmation.

Persist and confirm the role's checkpoint first, then apply the transition in
`docs/DEVELOPMENT-WORKFLOW.md`, verify the resulting project fields, and only
then complete the handoff. Read-only specialist roles return evidence to the
coordinator, who performs the external writes. Keep the `Owner` field aligned
with the next responsible role; `AgentWF` names the agentic workflow.

Never move an item out of `Demo`: that remains a human-only decision. Board
authority does not authorize merge, deployment, issue closure, or permission
changes. If an update is blocked, report the checkpoint URL, current and intended
status, and exact blocker; do not claim that the handoff is complete.

## Temporary demo delivery policy

Read `docs/TEMPORARY-DEMO-POLICY.md` before planning or handing off work.
Until the first external-user demo, it overrides conflicting test/CI gates in
this repository and role templates: Google Chrome only, CI triggers disabled,
human manual demo sufficient for acceptance, minimum change-related verification.
Do not substitute full local regression for paused CI. Focus on browser upload,
then basic reporting; defer work that does not unblock that demo.
The coordinator owns restoration immediately after that milestone.

## Stage 1 browser testing

Follow `docs/runbooks/stage-1-browser-testing.md`. Use installed Google Chrome
for automated and manual browser checks; no other browser or Safari gate applies
during the temporary demo policy.

## Working rules

- Prefer a thin vertical slice that produces observable learning.
- Keep work in progress low and make changes small, reversible, and reviewable.
- Use opaque identifiers. Never place PHI in source, fixtures, logs, URLs, issue
  text, screenshots, telemetry, or test output.
- Never add DICOM fixtures without provenance, checksum, expected behavior, and
  explicit de-identification approval. Synthetic fixtures are preferred.
- Treat authorization as a server-side responsibility and test tenant/case
  isolation negatively.
- Do not claim diagnostic suitability, HIPAA compliance, GDPR compliance, or
  production readiness from an engineering test result.
- Apply the temporary demo policy: minimum change-related checks and manual Chrome
  acceptance; no blanket regression gate. Report observed results, deferred checks
  and residual risk without treating omitted checks as passes.
- Record an ADR only when a decision materially constrains architecture, security,
  data handling, or future implementation.
- Do not publish, deploy, merge, or use external credentials unless the user has
  explicitly authorized that action.

See `docs/DEVELOPMENT-WORKFLOW.md` for risk tiers, agent routing, and handoffs.

## Telegram Notifications

Run the milestone notification as a separate command with `sandbox_permissions="require_escalated"`. Use the exact Python/helper/milestone command covered by the permission rule, and pass the JSON through stdin

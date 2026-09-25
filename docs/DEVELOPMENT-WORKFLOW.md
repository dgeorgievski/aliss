# Risk-tiered prototype workflow

> Temporary policy (2026-09-25): [initial user-demo delivery](TEMPORARY-DEMO-POLICY.md).
> Chrome only; CI triggers paused; manual human demo is sufficient for acceptance.
> Use minimum change-related verification, retain prior evidence, and defer full
> regression and cross-browser gates. This overrides conflicting requirements
> below and in role templates until the first external-user demo. The coordinator
> owns restoration at that milestone; mark omitted checks deferred, never passed.

Aliss optimizes for short learning cycles while applying additional assurance at
security, privacy, medical-data, and release boundaries. It does not use a full
SAFe release-train process during the engineering POC.

## Flow

Use a pull-based board with these states:

1. Ideas
2. Ready
3. Building
4. Verifying
5. Demo
6. Done or Discarded

Keep no more than one or two implementation slices active. A completed prototype
must end with a decision to discard, iterate, or harden.

## Manual Demo policy

Only a human may move an item out of Demo. Before moving it, the human must
record the Outcome and confirm that Risk and AgentWF remain appropriate.

| Outcome | Status transition | Additional action |
| --- | --- | --- |
| Discard | Demo → Discarded | Record what was learned |
| Iterate | Demo → Ready | Revise the hypothesis and acceptance criteria |
| Harden | Demo → Ready | Reassess Risk and select the appropriate AgentWF |
| Accepted after hardening | Demo → Done | Confirm that acceptance evidence is linked |

No GitHub Project workflow automatically advances an item out of Demo. The
manual transition is the explicit human learning and promotion decision.

## Authorization for bounded workflows

Preparation and execution are separate. Creating issues, drafting prompts,
assigning owners, and updating the board do not authorize specialist execution.
The human can authorize one role or a bounded workflow once; the coordinator
then progresses through the included roles without repeated handoff approvals.

Record the issue, accepted scope, included roles or named workflow, stopping
point, and source of authorization in the issue/checkpoint. Use the active
conversation to resolve these bounds; clarify only material ambiguity. Carry
the authorization forward in each handoff without expanding it.

| Human request or event | Coordinator behavior |
| --- | --- |
| "Create the issue and prepare the Architect prompt" | Persist the artifacts; do not start the Architect |
| "Start the System Architect review for issue #13" | Complete that review and its checkpoint/board updates; stop before the next role |
| "Run issue #13 through architecture, development, and QA" | Execute those roles, persist each checkpoint, update the board, and stop after QA; other required reviews remain outstanding |
| "Execute $assurance-review for issue #13 through Demo" | Run the workflow's required roles within accepted scope; stop in Demo for the human decision |
| Review identifies an ordinary implementation defect | Perform in-scope correction and independent reverification when covered by the authorization |
| Material scope change, unresolved blocker, or decision beyond authorization | Persist evidence and ask for the specific decision needed |
| Human pauses the work | Preserve progress and wait for permission to resume |
| Routine tool wait or session interruption | Continue under recorded authorization; no new role approval is required |

Authorization to execute a workflow is not permission to skip required reviews
or reopen accepted Stage 2 deferrals. An authorization ending at QA cannot be
treated as authorization for an additional Security/Privacy review, nor can the
issue advance to Demo while a required review is outstanding.

After each role, persist and verify the checkpoint and board updates before
continuing. If the next action is covered, proceed. At the authorized stopping
point, report evidence, actual board state, and the next action awaiting human
authorization. Existing merge, publication, deployment, issue-closure, permission,
and Manual Demo gates remain in force. See `AGENTS.md` for the repository-wide rule.

## Coordinator board updates

The coordinating agent in the Codex session is responsible for placing each
tracked issue in the correct project column after a role finishes. It has
repository and project access through the authenticated `gh` and `git` CLIs.
Use `gh` to update project fields; local Git commands do not update a board.

These routine transitions are authorized. Do not stop at a board recommendation
or ask the human to perform an update the coordinator can execute.

### Transition rules

Completion of one role is not completion of the issue. Evaluate the persisted
result, remaining gates, and actual next activity.

| Result or activity | Project Status | Next Owner |
| --- | --- | --- |
| Idea needs scope, architecture, or pre-implementation decisions | Ideas | Role responsible for the next decision |
| All required pre-implementation decisions are resolved; implementation can be picked up | Ready | Developer or Prototyper |
| Developer or Prototyper starts implementation | Building | Implementing role |
| Implementation is partial or needs code/test remediation | Building | Developer or Prototyper |
| Developer is ready for independent verification with required evidence | Verifying | QAS or next required reviewer |
| QAS passes but required Security/Privacy or other verification remains | Verifying | Next required reviewer |
| QAS or another reviewer finds an implementation defect requiring correction | Building | Developer |
| All required verification is complete and the outcome is ready for human demonstration | Demo | Human demo owner |
| Work is blocked by environment, access, or missing evidence without a known implementation defect | Keep current phase | Owner able to remove the blocker |

For a design revision, return to `Ideas` only when the accepted scope or design
must be reconsidered; do not treat ordinary bug fixing as a new idea. For
`BLOCKED`, record the blocker in the checkpoint instead of inventing a new
Status option. Never move out of `Demo` automatically, including to `Ready`,
`Done`, or `Discarded`.

Apply only the gates required by the selected workflow and accepted scope/risk
decisions. Do not reopen accepted Stage 2 deferrals as new Stage 1 gates.
A merged PR alone is not evidence for moving an issue to `Demo` or `Done`.

### Persist, update, verify, hand off

1. Read the role result and current issue/project state. Resolve the intended
   project, exact issue item, Status field, and destination option from live
   metadata. The Stage 1 board is
   [project 1](https://github.com/users/dgeorgievski/projects/1).
   Match the issue by repository and issue URL, not title or a similarly named PR.
2. Persist the complete checkpoint required by the selected workflow on the
   issue and confirm its comment URL. The coordinator publishes for read-only
   specialists. Include the next owner, next action, and intended transition.
3. Use `gh project` commands or `gh api graphql` to set the resolved Status
   option and the project's `Owner` field. Discover IDs rather than hardcoding
   project-item, field, or option IDs; consult CLI help as needed. If the issue
   is absent from the intended board, add that issue and resolve its item ID.
4. Preserve unrelated project fields. Keep `AgentWF` and `Risk` consistent
   with the accepted decision; do not silently reclassify risk or set a human
   demo `Outcome`. Role names in `Owner` are not GitHub user assignees.
5. Re-read the item and verify Status and Owner. If already correct, record a
   verified no-op. If the state changed concurrently, reconcile with the latest
   checkpoint/human decision rather than overwriting blindly.
6. Record the confirmed transition and next owner with the checkpoint (a brief
   amendment or follow-up is sufficient), then complete the handoff. Report
   the checkpoint URL and actual board state. Continue to the next role when
   covered by the recorded workflow authorization; otherwise stop and identify
   the next action awaiting authorization.

Checkpoint persistence must precede board advancement. If persistence or a
project update fails, retain the evidence, report which writes succeeded and
which failed, and identify the exact permission/tool blocker. Do not claim the
issue moved until the required writes are confirmed. Confirmed writes are
necessary for handoff; the next role must also be covered by existing role or
workflow authorization.
Do not request new credentials or change permissions to work around a failure.

This responsibility does not grant authority to merge a PR, deploy, close an
issue, or bypass the Manual Demo policy.

## Risk tiers and routing

| Tier | Typical work | Required workflow | Roles |
| --- | --- | --- | --- |
| 0 | UI mock, OHIF configuration spike, disposable API experiment | `$prototype-loop` | Prototyper |
| 1 | Worklist, case CRUD, upload progress, retained UI behavior | `$prototype-loop` | Developer; QAS when warranted |
| 2 | Identity, authorization, DICOM/data handling, persistence, audit, secrets, migrations | `$assurance-review` | Architect, Developer, QAS, Security/Privacy Reviewer |
| 3 | Shared deployment, milestone, retained medical data, clinical-pilot candidate | `$release-readiness` after assurance | Product Analyst as needed, Release Reviewer, human owner |

The highest affected tier controls the work. Small code changes can be high risk.
Large disposable UI experiments can be low risk.

## Agent roster

- **Prototyper:** time-boxed experiments and thin slices.
- **Product Analyst:** uncertain outcomes and acceptance criteria.
- **Developer:** maintained implementation and tests.
- **QAS:** independent behavioral and regression evidence.
- **System Architect:** Tier 2/3 architecture and trust boundaries.
- **Security/Privacy Reviewer:** sensitive-data and abuse-case review.
- **Release Reviewer:** milestone evidence and human-release handoff.

## Checkpoints

Coordinator reports use [the coordinator checkpoint template](templates/coordinator-checkpoint.md)
across workflows. Use the compact confirmation for routine role transitions;
use the full checkpoint for material decisions, pause/resume, and completion of
an authorized workflow. This organizes existing evidence and does not add a
review gate or require duplicate test execution.

Tier 0 work may remain local and disposable. Tier 1 and above should use the Aliss
work-item issue form. For tracked work, persist a role-completion checkpoint before a board update or
handoff, using the selected workflow's template where available. Also record a
checkpoint when scope or tier changes, work is blocked, or a session ends
unfinished. Reuse the role's complete result rather than duplicating it.

A useful checkpoint includes the risk tier, target branch and commit, acceptance
progress, exact evidence, decisions, shortcuts, residual risks, and one next
action. Never include PHI, credentials, tokens, private keys, or unsafe logs.

## Example prompts

Fast prototype:

```text
Use $prototype-loop for issue #12. Build the smallest browser slice that tests
the stated hypothesis with synthetic CR/DX data. Run focused checks and return a
discard, iterate, or harden recommendation. Do not deploy.
```

Sensitive change, bounded workflow execution:

```text
Execute $assurance-review for issue #18 within its accepted scope, from the
System Architect through Developer, QAS, and Security/Privacy review, including
in-scope corrections and independent reverification. Persist each checkpoint and
verify board updates before continuing. Stop at Demo, a material scope change,
or an unresolved blocker. Do not merge, deploy, close the issue, move it out of
Demo, or claim release readiness.
```

Milestone:

```text
Use $release-readiness for milestone issue #30 and the specified commit. Verify
the recorded assurance and macOS reproduction evidence, then return Ready for
human review or a precise blocker list. Do not deploy or merge.
```

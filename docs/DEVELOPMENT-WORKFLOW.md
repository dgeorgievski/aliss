# Risk-tiered prototype workflow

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

## Human authorization before role execution

Before starting or resuming any specialist task, the coordinator must have
explicit human authorization for that role and issue. This applies to the first
role on a newly created issue as well as subsequent roles. A request to draft
a prompt, create an issue, assign a role, or update the board is not execution
authorization. Workflow routing and checkpoint publication do not grant it.

For ambiguous instructions such as "coordinate the review", prepare the handoff
and clarify whether execution is authorized before launching the specialist.
Do not carry out that specialist's substantive task directly as coordinator.

| Human request or event | Coordinator behavior |
| --- | --- |
| "Create the issue and prepare the Architect prompt" | Create/persist the requested artifacts; do not start the Architect |
| "Start the System Architect review for issue #13 now" | Execute only the authorized Architect task |
| Architect finishes and names Security/Privacy Reviewer | Persist the result, update the board, and wait for human authorization |
| Human pauses a specialist | Preserve work; wait for explicit resume authorization |
| Routine command within an already authorized role task | Continue under existing task authorization and enforced execution controls |

At the end of authorized role work, persist and verify the checkpoint and board
updates, then report "Awaiting human authorization to start <role> on <issue>."
Do not automatically chain the next role. Normal tool waits, tests, and commands
within an active authorized task do not each require a new role authorization.

See `AGENTS.md` for the repository-wide execution gate. This gate does not
remove the coordinator's responsibility to publish results and update the board,
and it does not change the Manual Demo policy.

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
   the checkpoint URL and actual board state in the final response. Then wait
   for explicit human authorization before starting the next role.

Checkpoint persistence must precede board advancement. If persistence or a
project update fails, retain the evidence, report which writes succeeded and
which failed, and identify the exact permission/tool blocker. Do not claim the
issue moved until the required writes are confirmed. Confirmed writes are
necessary for handoff, but starting the next role also requires explicit human
authorization.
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

Sensitive change:

```text
Use $assurance-review for issue #18. Start the System Architect review of the
authorization boundary now. Persist the result and update the board, then wait
for my authorization before starting the next role. Do not implement, merge,
deploy, or claim release readiness.
```

Milestone:

```text
Use $release-readiness for milestone issue #30 and the specified commit. Verify
the recorded assurance and macOS reproduction evidence, then return Ready for
human review or a precise blocker list. Do not deploy or merge.
```

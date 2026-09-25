# Coordinator checkpoint

> Temporary policy (2026-09-25): [initial user-demo delivery](../TEMPORARY-DEMO-POLICY.md).
> Chrome only; CI triggers paused; manual human demo is sufficient for acceptance.
> Use minimum change-related verification, retain prior evidence, and defer full
> regression and cross-browser gates. This overrides conflicting requirements
> below and in role templates until the first external-user demo. The coordinator
> owns restoration at that milestone; mark omitted checks deferred, never passed.

Use for any tracked workflow: role handoff, pause/resume, scope decision, or
bounded-workflow completion. Persist on the work-item issue. This consolidates
specialist results; it does not replace their checkpoints or independently
approve their work.

Use the same metadata, outcome, evidence, findings, repository-state and handoff
sections as the role templates. Replace placeholders; remove guidance before
posting. Prefer a concise delta with links to detailed evidence. Do not reproduce
test matrices, raw logs, or full histories. Never include secrets, PHI, protocol
values, or unsupported compliance/release claims.

## Full checkpoint template

### Checkpoint

**Workflow:** <AgentWF and risk tier>  
**Role:** Coordinator  
**Issue:** <number and URL>  
**Checkpoint type:** <Handoff | Pause | Resume | Scope amendment | Workflow completion>  
**Previous checkpoint:** <URL or None>  
**Authorization:** <human decision URL/source; included roles/actions; exclusions>  
**Execution state:** <ACTIVE | PAUSED | STOPPED AT BOUNDARY | COMPLETED AUTHORIZED SCOPE>  
**Timebox:** <start, deadline, end/elapsed with timezone; or Not specified>  
**Target branch:** <branch>  
**Reviewed target:** <full SHA or Not yet reviewed>  
**Pull request:** <URL or None>  
**Result:** <READY FOR HANDOFF | PARTIAL | BLOCKED | READY FOR DEMO>  
**Overall issue acceptance:** <INCOMPLETE | BLOCKED | READY FOR HUMAN DEMO | HUMAN ACCEPTED, with decision link>

### Outcome summary

<Two or three sentences: observable progress, most important remaining gap, and
why execution continues or stops. A completed authorized workflow or scoped
review PASS does not imply overall issue acceptance.>

### Scope and decisions

- **Changed since previous checkpoint:** <delta or None>
- **Accepted scope/deferrals:** <links; only describe changes>
- **Authorization for next action:** <covered by existing authorization, or exact decision needed>

Publication-only authorization does not resume paused execution. Do not invent
a deadline or broaden scope from a routing/Owner change.

### Role results and evidence

| Role / scope | Reported result | Target | Confirmed checkpoint / evidence |
| --- | --- | --- | --- |
| <Developer, QAS, Security, or applicable role> | <exact scoped result> | <SHA> | <durable URL and concise observation> |

- **New coordinator verification:** <exact inspection commands/results or None; not specialist tests>
- **Retained evidence:** <source role, target/configuration, link, reason unchanged inputs remain applicable>
- **Evidence limitations:** <not run/interrupted/skipped checks and attribution limits, or None>

Do not relabel Developer evidence as independent QAS/Security execution. Link
exact commands and runtime provenance rather than copying them. A documentation-
only successor commit need not invalidate evidence; record the verified input
equivalence and reviewed target. Never infer equivalence from a commit title alone.

### Findings, remaining acceptance and human decisions

| Item | Status | Effect on demo/acceptance | Owner and next action |
| --- | --- | --- | --- |
| <product defect, evidence gap, environment blocker, or human decision> | <OPEN | BLOCKED | NOT RUN | RESOLVED | ACCEPTED DEFERRAL> | <blocking or nonblocking, with authority> | <owner/action> |

State None when empty. Keep scoped PASS separate from outstanding acceptance.
Distinguish a diagnostic timeout from a proven product/privacy defect. Preserve
historical failures and link resolution evidence. Accepted deferrals require a
human decision link; missing evidence is not a pass.

### Repository and runtime state

- **Local HEAD / working tree:** <full SHA; clean or named changes; observation source/time>
- **Published HEAD:** <full SHA and verification, or not verified>
- **Unpublished changes:** <commits/paths or None>
- **Application/test target versus evidence-only changes:** <SHAs and effect>
- **Runtime:** <active profile/origin; link to running image/artifact provenance, or not inspected>
- **Processes at stop:** <active/stopped/interrupted work and preserved runtime, or None>
- **External actions:** <push/merge/deploy/closure performed, not performed, or not verified>

Do not equate a successful build with the running images. Do not claim runtime
health after a pause without observation. Terminal or /tmp paths may supplement,
but cannot replace durable checkpoint evidence.

### Board and persistence confirmation

- **Role checkpoint(s):** <confirmed issue URLs>
- **Project/item:** <project and exact issue item>
- **Status:** <before -> verified after, or verified no-op>
- **Owner / NextRole:** <actual field names and verified values>
- **Risk / AgentWF / Outcome:** <verified values; preserve human-owned Outcome>
- **Verification:** <read-back method and timestamp>
- **Write failures:** <attempted action, succeeded writes, exact blocker, safe next step; or None>

Persist and confirm the specialist checkpoint before board advancement. If this
coordinator checkpoint itself carries a new decision, persist it first with
board update pending, then amend or append confirmation after the board read-back.
Never present intended values as observed. If unavailable, say NOT VERIFIED.
Do not change board state merely to fill this template.

### Handoff

- **Next owner:** <one role or named human>
- **Next action:** <one concrete action and completion condition>
- **Execution:** <continuing under linked authorization | awaiting specified decision | paused>
- **Stopping boundary:** <authorized scope/deadline/explicit stop>
- **Demo eligibility:** <ready or exact unresolved gate>

Existing authorization, publication, merge, deployment, closure and Manual Demo
policies remain in force. Never move an issue out of Demo automatically.
Template completion is not a new review gate or permission to resume work.

## Compact handoff confirmation

Use when the full specialist checkpoint is already persisted and the coordinator
only confirms routing. Use the full form for material decisions, pause/resume,
or workflow completion. Do not create both forms for the same event.

### Checkpoint

**Workflow / role:** <AgentWF, tier> / Coordinator  
**Issue:** <URL>  
**Type / result:** Handoff / <READY FOR HANDOFF or BLOCKED>  
**Authorization:** <link; next action covered or decision needed>  
**Target / role checkpoint:** <SHA> / <confirmed URL>  
**Outcome summary:** <scoped result; overall acceptance and remaining gap>  
**Board verified:** <Status; actual Owner/NextRole; Risk; AgentWF; Outcome; read-back time>  
**Next owner / action:** <one owner and concrete action>  
**Execution / stopping boundary:** <continue or stop, and why>

If persistence or board verification fails, report the exact blocker and mark the
handoff incomplete. Link unchanged repository/runtime context instead of
repeating it.

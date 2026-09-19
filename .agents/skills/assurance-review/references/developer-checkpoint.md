# Developer checkpoint

Use this template to persist the Developer's implementation outcome as a comment
on the work-item GitHub issue before independent verification. Replace every
placeholder and remove instructional text before posting. Report observed results,
not intended results. Do not include PHI, credentials, tokens, private keys,
unsafe logs, or regulatory, diagnostic, production, or release-readiness claims.

## Checkpoint

**Workflow:** `$assurance-review`  
**Role:** Developer  
**Issue:** <issue number and link>  
**Accepted scope/risk decision:** <comment link>  
**Target branch:** <branch>  
**Target commit:** <full immutable commit SHA>  
**Pull request:** <link or None>  
**Result:** <READY FOR VERIFICATION, PARTIAL, or BLOCKED>

### Outcome summary

<What observable POC outcome was implemented and whether the hypothesis can now
be demonstrated.>

### Scope delivered

- <implemented capability>

### Scope not delivered

- <excluded, deferred, incomplete, or blocked capability and reason>

### Changed paths

| Path | Purpose |
| --- | --- |
| <path> | <change> |

### Acceptance-criteria evidence

| Acceptance criterion | Status | Evidence |
| --- | --- | --- |
| <criterion> | <PASS, FAIL, BLOCKED, or NOT RUN> | <test, command, artifact, or observation> |

### Stage 1 POC baseline

| Required baseline control | Status | Evidence |
| --- | --- | --- |
| Synthetic fixtures only | <status> | <evidence> |
| Localhost-only Docker Compose boundary | <status> | <evidence> |
| Fixed Keycloak claim and role contract | <status> | <evidence> |
| Server-side clinic and case authorization | <status> | <evidence> |
| Dispatcher-only assignment | <status> | <evidence> |
| Same-clinic assignment-target validation | <status> | <evidence> |
| Tenant-scoped persistence | <status> | <evidence> |
| Optimistic assignment concurrency | <status> | <evidence> |
| Transactional case and audit mutation | <status> | <evidence> |
| No token or Study UID in application logs | <status> | <evidence> |
| Non-committed local secrets | <status> | <evidence> |
| Named-volume-only cleanup | <status> | <evidence> |

### Checks executed

| Command | Result | Evidence or observation |
| --- | --- | --- |
| <exact command> | <PASS or FAIL> | <concise observed result> |

### Demo reproduction

**Prerequisites:** <runtime and versions>

```text
<exact startup, seed, exercise, shutdown, and safe-reset commands>
```

<Expected observable successful and denied workflow results.>

### Implementation decisions

- <decision, rationale, and ADR link when applicable>

### Checks not run

- <check and reason, or None>

### Known shortcuts and Stage 2 deferrals

| Deferred concern | Current Stage 1 constraint | Stage 2 trigger or tracking issue |
| --- | --- | --- |
| <concern> | <how exposure is bounded for the local synthetic POC> | <issue/link or required trigger> |

Do not describe an unimplemented control as mitigation. Distinguish an accepted
risk from a verified control.

### Findings and blockers

- <finding, affected path, impact, and owner; or None>

### Residual risks

- <risk, consequence, and proposed owner; or None identified>

### Repository state

- **Working tree:** <clean or exact declared changes>
- **Generated artifacts:** <paths or None>
- **Migrations/data reset required:** <details or None>

### Handoff

- **Next owner:** <QAS, Developer, or named human>
- **Next action:** <one concrete action>
- **Board recommendation:** <Building -> Verifying, remain Building, or another explicit recommendation>

For `READY FOR VERIFICATION`, the normal next owner is QAS and the board
recommendation is `Building -> Verifying`. The Developer must not independently
approve its own work. For `PARTIAL` or `BLOCKED`, identify the one owner and
action needed to continue.

Do not change the work-item owner, advance its board status, or start independent
verification until this checkpoint comment is confirmed on the issue.

# Security/privacy review checkpoint

Use this template to persist an independent Security/Privacy Reviewer result as a
comment on the work-item GitHub issue. Replace every placeholder and remove
instructional text before posting. Use only sanitized evidence. Do not include
PHI, credentials, tokens, private keys, unsafe logs, or legal, regulatory,
diagnostic, or release-approval claims.

## Checkpoint

**Workflow:** `$assurance-review`  
**Role:** Security/Privacy Reviewer  
**Review phase:** <Pre-implementation or Post-remediation>  
**Issue:** <issue number and link>  
**Architecture checkpoint:** <comment link>  
**Repository baseline:** <branch and full commit SHA>  
**Result:** <READY FOR IMPLEMENTATION, REVISION REQUIRED, BLOCKED, PASS, or FAIL>

### Executive summary

<Security and privacy conclusion, highest risks, and whether work may proceed.>

### Scope and trust boundaries reviewed

<In-scope components, data, identities, trust boundaries, and explicit
exclusions.>

### Data and privacy assessment

<Data classification, collection and minimization, storage, logging, telemetry,
retention, deletion, disclosure paths, and assumptions.>

### Abuse cases and required negative tests

| Abuse or failure case | Required control | Required evidence or negative test |
| --- | --- | --- |
| <case> | <control> | <evidence> |

Include relevant cross-tenant access, privilege escalation, identifier
enumeration, stale identity or assignment, unsafe input, audit failure,
credential leakage, log disclosure, dependency failure, and denial-of-service
cases.

### Findings

| ID | Severity | Affected boundary or path | Exploit or failure scenario | Required remediation | Status |
| --- | --- | --- | --- | --- | --- |
| <SP-01> | <Critical, High, Medium, Low, or Info> | <location> | <scenario> | <action> | <Open, Accepted, or Resolved> |

State `No findings` when appropriate. Do not omit reviewed areas merely because
no finding was identified.

### Required implementation constraints

<Security and privacy invariants the Developer must preserve, including
authorization, isolation, failure behavior, audit, logging, secrets, bounded
inputs, and dependency configuration.>

### Acceptance-criteria coverage

| Acceptance criterion | Security/privacy coverage | Required clarification or evidence |
| --- | --- | --- |
| <criterion> | <Covered, Partial, or Not covered> | <detail> |

### Verification requirements

<Checks the Developer must run and evidence that QAS or this reviewer must
independently reproduce.>

### Evidence and omitted checks

- **Evidence inspected:** <issue material, files, commands, diagrams, or results>
- **Checks omitted:** <list with reasons or None>
- **Evidence limitations:** <limitations or None>

### Human decisions

- <decision or None>

### Residual risks

- <risk, affected boundary, and proposed owner; or None identified at this stage>

### Handoff

- **Next owner:** <one role or named human>
- **Next action:** <one concrete action>
- **Board recommendation:** <Keep in Ideas, move to Ready, return to Building, or another explicit recommendation>

For a pre-implementation result of `READY FOR IMPLEMENTATION`, the normal next
owner is Developer and the board recommendation is `Ideas -> Ready`, but only
after this comment is confirmed and all required human decisions are resolved.
For `REVISION REQUIRED` or `BLOCKED`, identify the owner who can resolve the
specific finding or decision. For a post-remediation review, use `PASS`,
`FAIL`, or `BLOCKED` and identify the next assurance step.

Do not change the work-item owner, advance its board status, or start the next
role until this comment is confirmed on the issue.

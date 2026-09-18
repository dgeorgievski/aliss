# Architecture review checkpoint

Use this template to persist a system architect result as a comment on the
work-item GitHub issue. Replace every placeholder and remove instructional text
before posting. Do not include PHI, credentials, tokens, private keys, or unsafe
logs.

## Checkpoint

**Workflow:** `$assurance-review`  
**Role:** System Architect  
**Issue:** <issue number and link>  
**Repository baseline:** <branch and full commit SHA>  
**Result:** <READY FOR SECURITY/PRIVACY REVIEW, REVISION REQUIRED, or BLOCKED>

### Executive summary

<Conclusion and the smallest reversible design in a few sentences.>

### Scope findings

<Confirmed scope, non-goals, ambiguities, and required issue changes.>

### Proposed architecture

<Component boundaries, responsibilities, dependencies, and migration impact.>

### Trust boundaries and data lifecycle

<Affected trust boundaries and the creation, use, persistence, and disposal of
relevant data.>

### Authorization model

<Roles, tenant or clinic isolation, object-level decisions, enforcement points,
and safe failure behavior.>

### Persistence, concurrency, and audit

<Transaction boundaries, constraints, versioning, audit behavior, and recovery
expectations.>

### Failure modes and abuse cases

<Failure cases and negative scenarios that require implementation or testing.>

### Verification gates

<Exact evidence required from the Developer, QAS, and Security/Privacy Reviewer.>

### Acceptance-criteria coverage

| Acceptance criterion | Supported | Clarification or constraint |
| --- | --- | --- |
| <criterion> | <Yes, No, or Partial> | <detail> |

### Decisions and ADR recommendation

- **ADR required:** <Yes or No>
- **Reason:** <reason>
- **Accepted constraints:** <list>
- **Unresolved human decisions:** <list or None>

### Evidence and omitted checks

- **Evidence inspected:** <files, commands, diagrams, or issue material>
- **Checks omitted:** <list with reasons or None>

### Residual risks

- <risk or None identified at this stage>

### Handoff

- **Next owner:** <one role or named human>
- **Next action:** <one concrete action>

Do not change the work-item owner, advance its board status, or start the next
role until this comment is confirmed on the issue.

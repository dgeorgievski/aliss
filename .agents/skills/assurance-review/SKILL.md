---
name: assurance-review
description: Design, implement, and independently validate Tier 2 Aliss changes that cross security, privacy, DICOM, persistence, or trust boundaries.
---

# Assurance review

Use this workflow for Tier 2 changes or when the risk tier is uncertain. It adds
targeted assurance without invoking milestone-release ceremony.

## Persist before handoff

Persist each role's complete result to the work-item GitHub issue before changing
the owner, advancing the board item, or starting the next role. The coordinating
agent owns this checkpoint when a specialist role is read-only. Record the role,
result, reviewed branch and commit, evidence, decisions, residual risks, and one
next owner and action. Do not continue if the write is not confirmed.

For a system architect handoff, read and use the
[architecture checkpoint template](references/architecture-checkpoint.md).

For a security/privacy reviewer handoff, read and use the
[security/privacy checkpoint template](references/security-privacy-checkpoint.md).

For a developer handoff, read and use the
[developer checkpoint template](references/developer-checkpoint.md).

For a QAS handoff, read and use the
[QAS checkpoint template](references/qas-checkpoint.md).

## Workflow

1. Establish a GitHub issue containing outcome, scope, non-goals, acceptance
   criteria, affected data, trust boundaries, and required evidence. Ask for
   human decisions that materially change product, clinical, privacy, or security
   behavior.
2. Have the system architect review the smallest reversible design. Add or update
   an ADR only when the decision is durable and material.
3. Have the security/privacy reviewer identify abuse cases and required negative
   tests before implementation when feasible.
4. Have the developer implement the accepted scope and run all applicable checks.
5. Have QAS independently reproduce acceptance, regression, isolation, and
   failure-path evidence against the target commit.
6. Have the security/privacy reviewer validate remediation and remaining exposure
   for security-sensitive changes.
7. Return PASS, FAIL, or BLOCKED per acceptance criterion with one next owner and
   action. Use `$release-readiness` only if the result is being promoted to a
   Tier 3 milestone.

Roles may analyze independently in parallel, but agents must not edit overlapping
files concurrently. Implementation cannot approve itself. Never place PHI,
credentials, or unsafe command output in issues or evidence.

## Required evidence

Record the immutable target commit, changed trust boundaries, exact checks and
results, negative cases, omitted checks, findings, decisions, and residual risk.
Do not claim regulatory compliance, diagnostic suitability, or release readiness.

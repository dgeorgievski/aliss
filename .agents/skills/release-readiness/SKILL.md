---
name: release-readiness
description: Evaluate an Aliss milestone, shared deployment, or clinical-pilot candidate for human release review after independent assurance.
---

# Release readiness

Use this workflow for Tier 3 work: a shared or cloud deployment, retained medical
data, a milestone release, or anything proposed for promotion beyond the
engineering POC.

## Preconditions

- The target branch and immutable commit are identified.
- Acceptance criteria and scope are stable.
- QAS has independently validated the target.
- Tier 2 security and privacy findings are resolved or explicitly accepted by an
  authorized human.
- No real patient data is introduced under the Stage 1 POC authorization.

## Review

Have the release reviewer verify:

1. build, test, lint, dependency, secret, and security results;
2. reproducible startup and smoke-test evidence on Apple Silicon macOS;
3. identity, authorization, DICOMweb, audit, storage, and logging behavior;
4. database migration, backup, restore, rollback, retention, and deletion plans
   where applicable;
5. runbooks, architecture decisions, known limitations, and unresolved risks;
6. that wording accurately distinguishes engineering demonstration, clinical
   pilot, diagnostic use, and regulatory approval.

Return either `Ready for human review` or `Blocked`, followed by the evidence,
blockers, residual risks, and exact human action required. This workflow does not
authorize deployment, pull-request creation, merge, use of credentials, real
patient data, or clinical operation.

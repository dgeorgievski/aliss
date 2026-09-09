---
name: prototype-loop
description: Build and evaluate fast Aliss experiments or thin product slices that do not cross sensitive data, security, or release boundaries.
---

# Prototype loop

Use this as the default workflow for Tier 0 experiments and Tier 1 product
slices. Its outcome is learning, not a production-readiness claim.

## Route by risk first

Use `$assurance-review` instead if the work changes authentication,
authorization, health-data or DICOM handling, de-identification, persistence,
audit records, logging, secrets, network exposure, report integrity, database
migrations, or deployment. When uncertain, treat the work as Tier 2.

## Workflow

1. State the user, hypothesis, smallest observable result, time box, and
   keep-or-discard signal. For Tier 1, record these in a GitHub issue.
2. Inspect relevant code and build the smallest end-to-end slice. Prefer a
   prototyper for disposable exploration and a developer for retained code.
3. Use only synthetic or explicitly approved de-identified CR/DX fixtures.
4. Run the fastest relevant build, lint, unit, integration, and browser checks.
   Record exact commands and observed results.
5. Demonstrate the result and select one outcome: discard, iterate, or harden.
6. If hardening crosses a sensitive boundary, stop and hand off to
   `$assurance-review` with the diff, evidence, shortcuts, and open risks.

Do not add release ceremony, durable abstractions, or infrastructure that is not
needed to test the hypothesis. Do not publish or deploy without explicit user
authorization.

## Handoff

Return the hypothesis result, changed paths, checks, evidence, known shortcuts,
decision, and next action. Keep this checkpoint concise; per-gate issue comments
are not required for ordinary Tier 0 or Tier 1 work.

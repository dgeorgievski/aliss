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
work-item issue form. Do not require a comment after every role handoff. Instead,
record a checkpoint when scope or tier changes, work is blocked, a session ends
unfinished, assurance completes, or a milestone is handed to a human.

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
Use $assurance-review for issue #18. Review the authorization boundary, implement
the accepted scope, and have QAS and the security/privacy reviewer independently
validate the target commit. Do not claim release readiness.
```

Milestone:

```text
Use $release-readiness for milestone issue #30 and the specified commit. Verify
the recorded assurance and macOS reproduction evidence, then return Ready for
human review or a precise blocker list. Do not deploy or merge.
```

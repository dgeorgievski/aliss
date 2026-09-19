## Recommendation

I would not use full SAFe for `aliss` during the engineering POC.

I recommend a **risk-tiered Lean/Kanban workflow with continuous delivery**:

* Default path: rapid hypothesis → prototype → demo → learn.
* Additional assurance gates only when a change crosses a security, data, clinical, or release boundary.
* Reintroduce the full evidence-gated workflow when moving toward a clinical pilot.

SAFe is most valuable when coordinating multiple teams, shared dependencies, and a common release train. `aliss` currently has one product, one monorepo, a small development surface, and high uncertainty. The immediate constraint is learning speed, not cross-team alignment.

Your Robin harness is well designed, but its sequential BSA → Architect → Developer → QAS → RTE handoffs add latency to experiments. Its own documentation describes `safe-ai-dlc` as appropriate for larger, dependent initiatives, which is not yet the shape of `aliss`. See the [Robin SAFE harness](https://github.com/dgeorgievski/robin/blob/master/docs/SAFE-HARNESS.md) and [agent definitions](https://github.com/dgeorgievski/robin/tree/master/.codex/agents).

## Proposed operating model

Call it **Risk-Tiered Prototype Flow**:

```mermaid
flowchart LR
    A["Hypothesis"] --> B["Thin slice"]
    B --> C["Automated checks"]
    C --> D["Demo and evaluate"]
    D --> E{"Keep?"}
    E -->|No| F["Discard"]
    E -->|Yes| G["Harden"]
    G --> H["Assurance gate"]
```

Use a Kanban board with:

1. Ideas
2. Ready
3. Building
4. Verifying
5. Demo
6. Done or Discarded

Limit active development to one or two slices. Kanban explicitly emphasizes controlled WIP, flow, cycle time, and just-in-time process improvement rather than mandatory ceremonies. [The Kanban Guide](https://kanbanguides.org/the-kanban-guide/2025.5/) is a good minimal foundation.

## Risk tiers

| Tier                   | Examples                                                                       | Required workflow                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 0 — Experiment         | UI mock, OHIF configuration spike, disposable API exploration                  | Builder; basic lint/build; may be discarded                                         |
| 1 — Product slice      | Worklist screen, case CRUD, study upload progress                              | Issue with outcome and acceptance criteria; Developer; automated tests; PR review   |
| 2 — Sensitive boundary | Authentication, authorization, DICOM access, audit logging, persistence        | Architect review; Developer; independent QAS/security review; ADR where material    |
| 3 — Release boundary   | Shared demo, cloud deployment, retained medical data, clinical-pilot candidate | Full BSA → Architect → Developer → QAS → release-readiness flow with human approval |

The trigger should be the risk of the change, not its size. A ten-line authorization change deserves more scrutiny than a thousand-line disposable UI experiment.

## How I would adapt your agents

| Robin agent                   | Recommendation for `aliss`                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| BSA                           | Invoke only for unclear workflows, major features, or Tier 3 work                               |
| System Architect              | Invoke for trust-boundary, persistence, identity, DICOM, and deployment decisions               |
| Developer                     | Keep as the primary implementation agent                                                        |
| QAS                           | Keep; use lightweight review for Tier 1 and independent evidence review for Tier 2–3            |
| RTE                           | Do not use for ordinary prototypes; invoke only for milestone or release readiness              |
| New Prototyper                | Add a time-boxed agent optimized for thin vertical slices and explicit discard/harden decisions |
| New Security/Privacy Reviewer | Invoke for authentication, authorization, PHI exposure, logging, uploads, and dependencies      |

I would implement three repository workflows:

* `$prototype-loop`: default, fast, single-slice workflow.
* `$assurance-review`: Tier 2 security and architecture validation.
* `$release-readiness`: full milestone evidence and human handoff.

## Delivery practices

Use short-lived branches or trunk-based development, small PRs, and fast automated feedback:

* Build, lint, unit tests, dependency scanning, and secret scanning on every PR.
* Target under ten minutes for the normal CI path.
* Keep prototypes behind feature flags where necessary.
* Record ADRs only for decisions that constrain future work.
* Promote prototype code to maintained code only after tests, error handling, security review, and documentation are added.
* Demonstrate progress every few days rather than waiting for a sprint or PI boundary.
* Track cycle time, work-item age, throughput, escaped defects, and discarded experiments.

This matches continuous-delivery guidance: small changes, continuous testing, pervasive security, short-lived branches, and deployable software reduce release risk—including in regulated environments. See [DORA’s continuous-delivery guidance](https://dora.dev/capabilities/continuous-delivery/).

## When SAFe becomes appropriate

Reconsider a fuller SAFe model when `aliss` has several durable teams—for example:

* Portal and mobile team.
* Imaging/viewer team.
* Backend and integration team.
* Platform/security team.
* Clinical operations and regulatory workstream.

At that point, shared dependencies and synchronized milestones may justify an ART-style coordination layer. Even current SAFe guidance describes the ART in terms of cross-team collaboration and system-level concerns that no single team can handle alone. [Scaled Agile’s current ART guidance](https://framework.scaledagile.com/blog/ai-native-safe-session-3-ai-native-teams-roles-and-arts) also recognizes continuous, flow-based work inside teams.

For Stage 1, keep the safety discipline from Robin, but apply it at risk boundaries rather than forcing every prototype through five formal handoffs.

Added the risk-tiered agent harness to `aliss` on `master`.

Commit: [`5d05108`](https://github.com/dgeorgievski/aliss/commit/5d051085fced6ec5d7be0ecaf3470813b6f567d9)

### Added

* Seven agents: Prototyper, Product Analyst, Developer, QAS, System Architect, Security/Privacy Reviewer, and Release Reviewer
* Three Codex workflows:

  * `$prototype-loop`
  * `$assurance-review`
  * `$release-readiness`
* Root `AGENTS.md` with risk-based routing and project guardrails
* GitHub work-item issue form
* [Development workflow guide](https://github.com/dgeorgievski/aliss/blob/master/docs/DEVELOPMENT-WORKFLOW.md)
* Updated README and Codex configuration

All skills passed the Codex skill validator. TOML and YAML files parse successfully, and the remote repository contains all 15 expected files with matching hashes.

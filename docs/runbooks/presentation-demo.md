# Local presentation preparation and reset

Issue #29 is a local engineering demonstration with synthetic data and fictional
report text. Chrome only, desktop 1440 × 900. Existing upload/reporting evidence
remains applicable; this runbook adds a dedicated disposable environment.

## Preparation

From the repository root, with existing local credentials initialized as described
in the local setup runbook and Docker's default local Colima daemon available:

```sh
python3 scripts/prepare-presentation-demo.py
```

Do not set Docker or Compose environment overrides. The command fixes the project
to `aliss29-presentation`, context to `colima`, and endpoint to the local default
Colima socket. Review its resource preview, then type `aliss29-presentation`.
There is no force/yes switch. The same command performs every later reset.
The stack build may take several minutes; errors are sanitized by stage.

The `.local/presentation-demo-owner.json` marker binds this repository, project and
daemon. The first run creates it only after proving the target absent and obtaining
confirmation. Preserve it across resets. The script refuses adoption of existing
unmarked resources, a changed daemon, symlinked control paths, unsafe mounts,
foreign attachments and custom volumes. A lock prevents overlapping invocations.
Do not manually create or edit a marker to override a refusal.

Only this project's verified containers, networks and named PostgreSQL/archive
volumes (including the optional seed volume if owned and present) are disposable.
Reset destroys its uploads, UID reservations, cases, assignments, reports and local
audit history. No application deletion API or global Docker cleanup is involved.
Source datasets, repository/prepared fixtures, credentials and other environments
are outside the boundary. Credential/fixture bytes and permissions are checked
before and after execution without printing their contents. An unrelated port
8080 listener blocks preparation; it is never stopped automatically.

## Starting state

A successful command reports an empty workflow database/catalog and empty Orthanc
archive, initialized demo identities, and the portal at `http://127.0.0.1:8080`.
Existing migrations and Compose dependencies establish the schema and assignment
directory. The seed profile is never activated. The approved geometric CR phantom
is generated only when absent and otherwise checksum-validated against its
committed provenance manifest. Upload `.local/presentation-upload/phantom-1-1.dcm`
as Clinic User A. Do not seed this study before the upload/create-case journey.
Existing public-radiograph derivative preparation remains separate; the reset
never modifies those prepared files. Use only its reviewed derivative if choosing
that separately documented presenter input.

## Recovery and safeguards

A failure never reports readiness. Resolve the stated local prerequisite and run
the same guarded command again, review the inventory and reconfirm the project.
After partial disposal, startup remains blocked until all owned persistence is
removed; after partial startup, the next run disposes both database and archive
before recreating them. Do not manually edit the database, adopt unknown resources,
remove the marker, prune Docker, or broaden the target as a shortcut. If ownership
cannot be established, stop and request a scoped operator decision.

Docker/host administrators remain trusted: they can alter resources or forge local
metadata outside the script's lock. This is accident prevention for a dedicated
local demo, not a hostile-host security boundary.

## Presentation sequence and fallback

Use the existing [browser upload runbook](browser-upload.md) and
[basic reporting runbook](basic-reporting.md) for the role journey. Rehearse
Clinic User upload/create → Dispatcher assign → Radiologist view/draft/finalize →
Clinic User read final report, then reset and repeat with the same upload file.
Record the exact source commit and image IDs used for the demonstration.
Keep any separately seeded fallback in a separately named environment, clearly
identified as a fallback that skips upload; never enable seed in this reset target.
If preparation cannot finish safely, stop the live journey and use the previously
accepted predecessor evidence rather than improvising persistence changes.
Human Chrome acceptance remains a separate Demo decision.

## Bounded walkthrough decisions

The initial walkthrough was source/runbook inspection because no stack was running.
These are source-confirmed corrections, awaiting the live Chrome walkthrough:

| Screen/action | Demonstrable friction | Smallest correction | Acceptance criteria |
| --- | --- | --- | --- |
| Signed-in shell | Role is implicit in navigation | Explicit authenticated role label | 1, 5 |
| Clinic cases / radiologist detail | Raw assignment enum and internal version distract from next action | Plain assignment label, separate authorized final-report availability, next-action text | 1, 2 |
| Empty lists / create case | No next-step explanation; old empty state asks operator to seed | Explain upload → create → assign and link existing pages | 1, 5 |
| Assignment | Pending button remains active; interrupted response looks like confirmed failure | Immediate guard, disabled controls, saved-worklist reconciliation, stale-action refusal after refresh failure | 3, 4, 6 |
| Report save/finalize | Interrupted response invites blind retry | State unknown outcome, preserve authorized edits, direct deliberate reload with existing discard warning | 3, 4, 6 |
| Upload/create success | No consistent clinic-list return route | Existing list link and dispatcher next action | 1, 5 |
| Demo preparation | Prior rehearsals require manual environment selection | Guarded fixed-project recreation and approved unseeded upload file | 7–9 |

The reporting dependency is accepted and merged: issue #27 / PR #28. Browser upload
is accepted and merged: issue #25 / PR #26. No new report state, backend lifecycle,
end-user deletion feature or platform redesign is introduced.

### Local startup blocker observed on 2026-09-27

The first preparation attempts built the images but Docker could not create the
remaining dedicated network: `all predefined address pools have been fully
subnetted`. The dedicated `aliss29-presentation_imaging` network and ownership
marker remain from partial startup; no dedicated containers or persisted volumes
were created. No live walkthrough or two-cycle rehearsal is claimed.

Stop and ask the local operator to resolve Docker network capacity. Do not prune,
remove unrelated networks, or change daemon configuration as an implicit reset
step. Once the operator resolves capacity and authorizes resumption, rerun the
same guarded command; it will preview and require confirmation before removing
only the remaining owned demo resources and preparing the complete fresh stack.

Human-authorized retries after restarting the Docker host again reached the guarded
project preview and confirmation, then failed at startup. A fixed allowlisted
diagnostic now confirms the same address-pool exhaustion without printing raw
subprocess output. Current partial state is the owned
`aliss29-presentation_edge` network (replacing the original partial imaging network)
and preserved ownership marker; no dedicated containers or volumes exist. Runtime
work stopped again. The operator must resolve Docker network capacity before the
walkthrough; restarting the host alone did not resolve this observed failure.

### Migration scratch storage correction, 2026-09-27

After the operator increased the Colima network pool, startup passed network
creation and the service/migration chain. The final inventory then correctly
refused four anonymous volumes inherited from the PostgreSQL image by its four
completed migration containers. The workflow did not report readiness.

Migration services now explicitly mount `/var/lib/postgresql/data` as tmpfs:
they run only `psql` against the database service and need no local database.
The reset validates this exact scratch mount and continues to refuse anonymous
volumes. Existing anonymous-volume attachments are not automatically adopted or
removed by this correction. A separate scoped operator decision is required for
recovery of the already-created migration containers; preserve their anonymous
volumes unless deletion is explicitly authorized. No global cleanup is part of
this command.

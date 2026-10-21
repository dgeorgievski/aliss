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

## Cleanup after a demo

Use the Bash entry point from any working directory. Python 3 and Docker CLI are
required, along with the existing `.local/presentation-demo-owner.json` marker.
Unset Docker, Compose, Colima and Lima environment overrides first. The default
command previews the registered `aliss29-presentation` resources without removal:

```bash
./scripts/cleanup-demo.sh --help
./scripts/cleanup-demo.sh
./scripts/cleanup-demo.sh --execute
./scripts/cleanup-demo.sh --execute --delete-data --stop-colima
```

`--execute` prompts you to type `aliss29-presentation`, then removes its verified
containers and networks. Named PostgreSQL, Orthanc and optional seed volumes are
preserved unless `--delete-data` is supplied. That flag permanently deletes this
demo's business records, reports, audit history and imaging data together. Source
fixtures, prepared upload files, credentials and the ownership marker remain.
Use the preparation command above to rebuild; it also resets retained demo data.

`--stop-colima` stops the default Colima VM after successful cleanup. It refuses
shutdown if other Docker containers are running and leaves the VM disk and other
projects' storage intact. The profile is shared: stopping it also interrupts any
non-Docker work inside that VM; select this option only when that is intended.
Restart it with `colima --profile default start` before preparing the next demo.
Add either optional flag without `--execute` to preview the corresponding plan.

Cleanup reuses the preparation lock, ownership, daemon and attachment checks. It
refuses unregistered resources and never prunes Docker or deletes the Colima VM.
Failure may leave a partially removed demo; resolve the prerequisite and repeat
the same command. It does not start Colima automatically. Other historical demo
projects and host-installed PostgreSQL are outside this script's scope; use the
[Colima maintenance runbook](colima-maintenance.md) to inspect them individually.

## Bounded walkthrough decisions

The initial walkthrough was source/runbook inspection because no stack was running.
The source-confirmed corrections below were subsequently exercised by the
Developer walkthrough and independent Chrome cycles linked in the current status.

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

## Current verified state, 2026-09-27

At source commit `28bb9a69ebc520635b6b8ad0bfb04e1d52016c3d`, the
[Developer walkthrough](https://github.com/dgeorgievski/aliss/issues/29#issuecomment-5858897927)
and [independent QAS](https://github.com/dgeorgievski/aliss/issues/29#issuecomment-5859021950)
completed the scoped technical checks.
[Final Security review](https://github.com/dgeorgievski/aliss/issues/29#issuecomment-5859060048)
also passed its scoped review; human acceptance remains pending. QAS completed two real Chrome
upload → create → assign → OHIF view → save/reopen draft → finalize → clinic read
cycles, separated by the guarded reset and using the same unchanged synthetic
upload. The checkpoints record exact image IDs, test results and limitations.

The local `aliss29-presentation` runtime at `http://127.0.0.1:8080` now contains
cycle 2's synthetic study, case and finalized fictional report; it is **not empty**.
Before presenting a fresh upload of the same study, run the preparation command
above, review its inventory and confirm the project. Human Chrome acceptance
remains pending; automated verification does not accept the demo.

QAS observed unchanged unrelated resource metadata and protected credential/fixture
bytes and permissions across reset. Four anonymous volumes from the earlier failed
attempt remain untouched and unmounted. Their deletion is not part of this reset
and would require a separate scoped operator decision.

## Resolved startup history and prevention

Initial attempts and retries after a host restart failed with Docker address-pool
exhaustion, leaving only partial owned networks and the ownership marker. The
operator then increased Colima's network pool and purged the old pool; subsequent
startup passed network creation. Those earlier partial states are historical.
Never prune unrelated resources or change daemon configuration as an implicit
preparation step; resolve any recurrence through a scoped operator decision.

The first successful service startup exposed another guarded refusal: the
PostgreSQL image had created anonymous `/var/lib/postgresql/data` volumes for four
completed `psql` migration containers. Migration services now explicitly use tmpfs
at that otherwise unused path, and the reset validates it while continuing to
refuse anonymous mounts. They access the database service rather than storing a
local database.

Under [explicit human approval](https://github.com/dgeorgievski/aliss/issues/29#issuecomment-5858850884),
only those four revalidated stopped migration containers were removed, without
force or volume deletion. The four anonymous volumes were preserved. The ordinary
guarded command then rebuilt successfully, verified empty database/archive state
and preserved protected inputs; QAS independently repeated the reset between its
two cycles. This one-off approved recovery is not a general bypass or permission
to adopt unknown resources, edit the ownership marker or broaden cleanup.

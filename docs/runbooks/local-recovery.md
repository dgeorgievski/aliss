# Internal synthetic recovery

Issue #33 is an internal-only Stage 1 engineering workflow. Independent assurance
and human AC10 are separate gates. Use only approved synthetic source data and
installed Google Chrome. Do not use this runbook on ordinary development,
`john-demo`, issue31, or an existing target.

## Prerequisites and boundaries

Use the same clean implementation commit, Docker's local `colima` context,
standalone `docker-compose`, Python standard library, Node and existing portal
Playwright dependencies. Images must be locally available at the recorded IDs.
Supply the normal local `.env` separately; never copy it into bundles, command
arguments, logs or build contexts. The wrapper does not print resolved config.

Choose a new source and target name matching `aliss33-source-XXXXXXXX` and
`aliss33-target-XXXXXXXX`, where X is lowercase alphanumeric. Fixed physical
portal ports 18090/18091 and proxy ports 18092/18093 must be unused. The wrapper
refuses conflicting resources; it never stops the occupant or deletes anything.
The generated private model contains only postgres, orthanc, keycloak, api and
portal; only the portal publishes a loopback port. Storage networks are internal.

Create a private directory outside all checkouts and build contexts, for example
`/private/tmp/aliss33-private-<unique>`, with mode 0700. Keep its path as CONTROL.
It contains sensitive copies despite the fictional demonstration. Temp storage
is not durable disaster protection. At least 4 GiB must be free on both host and
Docker VM for capture/restore. Do not clean unrelated resources to make space.

## Commands

Run from the issue33 worktree. Substitute explicit paths and the selected names;
ENV_FILE points to existing separately supplied configuration. These placeholders
are shell variables that the operator sets, not literal defaults in the wrapper.

```sh
python3 scripts/recover-local.py prepare-source --control "$CONTROL" --project "$SOURCE" --env-file "$ENV_FILE"
python3 scripts/imaging/generate.py --output "$CONTROL/synthetic"
chmod 700 "$CONTROL/synthetic"
chmod 600 "$CONTROL"/synthetic/*.dcm
node tests/security/recovery-browser.mjs populate "$CONTROL" "$ENV_FILE" "$PORTAL_DEPENDENCIES"
python3 scripts/recover-local.py backup --control "$CONTROL" --project "$SOURCE" --env-file "$ENV_FILE"
python3 scripts/recover-local.py restore --control "$CONTROL" --project "$TARGET" --env-file "$ENV_FILE" --bundle "$CONTROL/<complete-operation-id>"
node tests/security/recovery-browser.mjs verify "$CONTROL" "$ENV_FILE" "$PORTAL_DEPENDENCIES"
```

PORTAL_DEPENDENCIES is the portal directory containing installed `node_modules`.
The focused Chrome harness uses new private profiles, preserves canonical
origins, uploads generated fixtures through the application, assigns the case,
and saves two finals plus an amendment draft. It writes only private case
references/results. It never runs the presentation reset or global password
seeding scripts. Do not navigate to canonical 8080 in an ordinary browser profile.
For a manual session use the same explicit target proxy and a separate Chrome
profile, with loopback bypass removed. Human acceptance remains NOT RUN until
observed by the human; the automated journey does not substitute for it.

Before backup, freeze direct SQL, migrations, seeds, archive administration and
identity changes. Close source browser activity. The wrapper closes ingress,
waits for graceful API exit, refuses remaining database clients, acquires locks,
checks archive jobs, captures, then resumes the original services. Failed or
interrupted output remains `<id>.partial`; only successful capture AND source
recovery permits publication with COMPLETE and local lineage registration.

The private manifest records creation time, application commit, migration and
realm recipe hashes, exact images/platforms, database version/locale, component
sizes and SHA-256. The fixed components are postgres.dump, orthanc.tar,
integrity.json and identity.json. COMPLETE contains the manifest digest.

Restore validates the fixed inventory, private lineage, compatibility and bytes,
then copies into private operation staging and validates again before loading.
It creates fresh volumes; restores with `pg_restore --exit-on-error
--single-transaction --no-owner` while retaining ACLs; compares cold archive
files before startup and logical hierarchy/original bytes afterward. Full-row
hashes, schema, sequences, saved report hashes and relationships are compared
before ingress. Later browser reads legitimately append audit events; keep
that phase separate from the pre-ingress comparison.

## Failure and restart

```sh
python3 scripts/recover-local.py recover-source --control "$CONTROL" --project "$SOURCE" --env-file "$ENV_FILE" --journal "$CONTROL/<operation>.journal.json"
python3 scripts/recover-local.py start --control "$CONTROL" --project "$TARGET" --env-file "$ENV_FILE"
```

Recovery verifies daemon, repository, configuration and exact container IDs.
It starts only unchanged services recorded running before maintenance. An
identity mismatch is a refusal, not permission to recreate a container. SIGTERM
and ordinary exceptions attempt recovery; SIGKILL/host loss can require the
explicit journal command. A failed target cannot use the supported start path.
Do not run unrestricted Compose up on a restored environment. No automatic
source deletion, target reset, prune, down or volume disposal is provided.

Private helper records identify individual bounded helpers, never reused PIDs.
Helpers have one required private network or cold archive volume, no Docker
socket/host binds, no privileges, dropped capabilities and CPU/memory/PID bounds.
Subprocesses have output/deadline bounds and emit only sanitized failure codes.

Conservative bundle bounds: 512 MiB per component, 8 MiB JSON, JSON depth 20 and
100,000 values, 20,000 archive members, 1 GiB cumulative archive size, 512-byte
paths and depth 16. Archives reject links, traversal, duplicate effective names,
sparse/special files, privileged modes and conflicting parent paths. No arbitrary
bundle-supplied commands, endpoints or image names are executed. SQL restore is
execution of trusted captured material, not validation of an untrusted dump.

## Focused checks and retention

```sh
python3 -m unittest discover -s tests/security -p 'test_recovery*.py' -v
node --test tests/security/recovery-proxy.test.mjs
python3 tests/security/recovery-interruption.py "$CONTROL" "$SOURCE" "$ENV_FILE"
```

The interruption test signals only its owned backup process and preserves the
source. Dangerous wrong-target/corruption/restart failures use private fixtures
and process-boundary test doubles. No blanket regression or CI dispatch is
required under the temporary internal-demo policy.

Retain the control directory, complete/partial bundles, journals, restore staging,
cold-file comparison archive, Chrome profiles, synthetic input batch and target
volumes for independent review. The operator must inventory and explicitly
approve disposal by exact owned path/resource. Removing a bundle does not remove
restored volumes or other copies, and deletion does not guarantee secure erasure.
FileVault/disk encryption has not been verified. Unsaved edits, API upload tmpfs,
cookies and transient sessions are not recovered; failed uploads may need their
original approved input batch. Cross-version or custom identity recovery requires
a separate decision.

### Seed client compatibility and review targets

Both application clients must match the pinned Keycloak import, including consent,
client authentication, bearer-only mode, authentication-flow overrides, logout,
scopes, origins and client attributes even when those fields are absent from the
seed JSON. The API import supplies `http://localhost` as its web origin and `+`
as its logout redirect default. Unknown client representation fields fail closed;
only enumerated administrative metadata and the secret-creation timestamp are
excluded from comparison. This does not support custom client policies. Normalized
identity evidence includes the enforced defaults, and bundles remain commit-bound.

After a correction, capture a new complete bundle at the corrected clean commit;
an earlier bundle is not evidence for that commit. For independent fresh restore,
coordinate use of port 18091 before starting. Retain the old target and all volumes.
If authorized, stop only its registered portal container (verify its exact ID and
ownership first), confirm 18091 and proxy port 18093 are free, then restore into a
new unused `aliss33-target-` project with an eight-character lowercase alphanumeric
suffix in the same private control root. Do not edit source code, reuse a populated
target, delete resources, or move canonical origins to obtain another port. Keep
old-target ingress stopped while the new target owns 18091. Later port handback
requires the reverse coordinated portal stop followed by the old target's guarded
`start` command; retained data is never reset.


### Authentication policy and failure quarantine

The fixed `scripts/recovery/identity-policy.json` is the supported pinned seed
import contract, not a policy learned during capture. It covers realm login,
registration/recovery, email, TLS, brute-force/OTP settings and bindings; the
referenced built-in flow definitions include nested providers, requirements,
priorities, configuration and required actions. Generated IDs and descriptive
labels are ignored. A matching alias with changed executions is refused. The
checked policy is recorded in identity evidence. Changing this contract requires
review; custom realm/flow recovery is unsupported.

Restore and guarded restart treat ingress activation as a transaction, including
post-start checks and READY persistence. Any exception or SIGTERM/SIGINT attempts
exact-owned portal closure followed by API closure before recording FAILED.
Closure checks daemon/repository, registered IDs, images, labels and configuration
independently for each ingress service; unrelated storage drift does not block a
safe stop. Ownership-mismatched containers are never stopped. A second TERM/INT
is ignored only during bounded quarantine. Failure to confirm closure or persist
FAILED reports `recovery-required-*`; registration alone is not proof of closure.
No volumes/data are removed. SIGKILL, host/daemon loss and dishonest administrators
remain outside this guarantee.

Capture requires a confirmed API exit0 (not exit143/137, OOM, timeout or uncertain
inspection), no database clients, and no receiving/processing upload under the
held table locks. Only ready or failed upload state may be captured. If a source
has an abandoned receiving/processing batch, capture refuses without rewriting it;
resolve that batch through its normal owned request/retry path first. Interrupted
capture remains unpublished and invokes exact-ID source recovery. The existing
120-second request /150-second host /170-second Docker budgets are unchanged.

# Colima resource cleanup and recovery

Use this runbook for the local default Colima Docker runtime on Apple Silicon
macOS. Run commands from the repository root. Documentation checked on
2026-10-01 with Colima 0.10.3 and Docker CLI 28.1.1; inspect installed command
help if using another version. These are operator procedures, not automatic
demo preparation steps. Creating this runbook does not authorize an agent to
execute cleanup or change the host configuration.

Start with inspection, then choose only the section that addresses the problem.
Preserve demo records, audit history, source fixtures, provenance and ignored
credentials. For the guarded `aliss29-presentation` reset, use the
[presentation runbook](presentation-demo.md); do not bypass its ownership checks
with the general commands below.

## 1. Confirm the target and measure usage

```sh
colima version
colima list
colima --profile default status
docker context inspect colima --format '{{.Endpoints.docker.Host}}'
```

The endpoint should be `unix:///Users/<your-user>/.colima/default/docker.sock`.
Stop if it points elsewhere. The following Docker commands explicitly select
that context rather than relying on the current global context.

```sh
docker --context colima compose ls -a
docker --context colima ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Labels}}'
docker --context colima system df -v
docker --context colima network ls
docker --context colima volume ls
colima --profile default ssh -- df -h
du -sh ~/.colima
df -h .
```

Docker usage, free space inside the VM, and free space on macOS are separate
measurements. Record the before/after totals locally. Keep detailed inventories
private; do not paste credentials, case data or raw logs into issues.

| Symptom | Start here |
| --- | --- |
| `all predefined address pools have been fully subnetted` or no non-overlapping pool | Sections 2 and 4 |
| Container error `network <id> not found`; discovery timeout | Section 3 |
| Large build cache or image usage | Section 5 |
| Large persistent volume usage | Section 6 |
| VM disk full even after cleanup | Section 7 |

## 2. Release one retired project's networks, keeping its data

`stop` retains containers and networks. `down` removes the selected project's
containers and networks; without `--volumes`, named volumes remain. Container
writable layers are lost, so check mounts and ownership first. Aliss PostgreSQL
and Orthanc use named volumes; API transport files are temporary.

Select the exact retired project after reviewing `compose ls -a`. The value
below is an example, not a default cleanup target:

```sh
ALISS_MAINT_PROJECT=aliss27-qas-20260925
docker --context colima ps -a \
  --filter "label=com.docker.compose.project=$ALISS_MAINT_PROJECT"
docker --context colima network ls \
  --filter "label=com.docker.compose.project=$ALISS_MAINT_PROJECT"
docker --context colima volume ls \
  --filter "label=com.docker.compose.project=$ALISS_MAINT_PROJECT"
```

Once the operator confirms the project can be taken down:

```sh
DOCKER_CONTEXT=colima COMPOSE_PROJECT_NAME="$ALISS_MAINT_PROJECT" \
  ./scripts/compose-local.sh --profile seed down
```

Do not add `-v`, `--volumes` or `--remove-orphans`. Investigate orphans separately
instead of silently broadening the target. Confirm project containers/networks
are gone and the expected volumes remain by repeating the three inventory
commands. Reusing this project later reuses its database/archive contents.

For an unattached network outside Compose, inspect its exact name and labels:

```sh
docker --context colima network inspect <reviewed-network-name>
docker --context colima ps -a --filter network=<reviewed-network-name>
docker --context colima network rm <reviewed-network-name>
```

Angle-bracket values throughout this runbook are placeholders: replace them
before execution. Never remove an attached network or disconnect containers as
a cleanup shortcut. Prefer exact removal to daemon-wide `network prune`, which
can remove unused networks belonging to other projects.

## 3. Recover containers referencing missing networks

Observed during the basic-reporting demo: PostgreSQL, Orthanc and Keycloak had
`network <id> not found` in Docker's state; portal/API were only `Created`.
`seed-passwords.sh` then timed out because discovery goes through the portal on
`localhost:8080`. This is distinct from running out of address pools.

Inspect state without dumping environment variables or credentials:

```sh
ALISS_MAINT_PROJECT=aliss27-demo-20260925
DOCKER_CONTEXT=colima COMPOSE_PROJECT_NAME="$ALISS_MAINT_PROJECT" \
  ./scripts/compose-local.sh ps -a
docker --context colima inspect "${ALISS_MAINT_PROJECT}-keycloak-1" \
  --format '{{.Name}} status={{.State.Status}} error={{json .State.Error}}'
```

Recreate the selected project's containers, retaining its named volumes:

```sh
DOCKER_CONTEXT=colima COMPOSE_PROJECT_NAME="$ALISS_MAINT_PROJECT" \
  ./scripts/compose-local.sh up --build -d --force-recreate
DOCKER_CONTEXT=colima COMPOSE_PROJECT_NAME="$ALISS_MAINT_PROJECT" \
  ./scripts/verify-local-topology.sh
DOCKER_CONTEXT=colima COMPOSE_PROJECT_NAME="$ALISS_MAINT_PROJECT" \
  ./scripts/seed-passwords.sh
```

Run each command only after the previous one succeeds. Recreation interrupts
this project. Only one project can occupy the canonical loopback port 8080;
stop another project using that port before recovery. Do not delete volumes to
fix a network error. Use the guarded preparation procedure for the presentation
project rather than this generic recovery sequence.

## 4. Increase address-pool capacity when retirement is insufficient

Each ordinary Aliss project creates three networks: edge, business and imaging.
Many retained projects can exhaust available subnets. Inventory their subnets:

```sh
docker --context colima network ls -q | while IFS= read -r network_id; do
  docker --context colima network inspect "$network_id" \
    --format '{{.Name}} {{json .IPAM.Config}}'
done
netstat -rn -f inet
colima --profile default ssh -- ip route
```

First release reviewed retired projects using section 2. If more capacity is
needed, schedule a maintenance window: changing the default profile affects all
its projects. Back up `~/.colima/default/colima.yaml`, record current settings,
and stop affected stacks. Check candidate ranges against LAN, VPN, VM and Docker
routes; a private address range is not automatically conflict-free.

```sh
colima --profile default stop
colima --profile default start --edit
```

In the editor, merge into the existing `docker:` mapping; do not add a duplicate
key or replace unrelated settings. This example allocates 256 /24 networks from
one /16, **only if this range is unused in your environment**:

```yaml
docker:
  default-address-pools:
    - base: 10.203.0.0/16
      size: 24
```

This setting controls Docker bridge allocation, not Colima's `network.subnet`.
Existing networks keep their allocations; new networks use the new defaults.
Do not purge the old pool globally. Migrate a reviewed project with `down`
without volumes and then restart it. If the config prevents startup, restore
the saved configuration and start Colima again.

After restart, check status, restart the intended stack with `start-local.sh`
using its explicit context/project, and run `verify-local-topology.sh`. Inspect
its networks to confirm the resulting subnets. See the
[Colima configuration schema](https://raw.githubusercontent.com/abiosoft/colima/main/embedded/defaults/colima.yaml)
and [Docker daemon configuration](https://docs.docker.com/reference/cli/dockerd/).

## 5. Reclaim caches and images

These steps affect the entire default Docker runtime, including other projects.
Review `system df -v` and agree on cache/image cleanup with their owners first.
They retain volumes but may require later rebuilds or downloads.

```sh
# Build cache only; retain the interactive confirmation.
docker --context colima builder prune --filter 'until=168h'

# Dangling images only; no -a and no forced confirmation bypass.
docker --context colima image prune

# Colima's downloaded VM assets, separate from Docker images/cache/volumes.
colima prune --help
colima prune
```

For exact image removal, review `docker --context colima image ls` and remove
only a confirmed obsolete image with `docker --context colima image rm
<reviewed-image-id>`. Do not force removal. If using a separate Buildx builder,
inspect `docker --context colima buildx ls` and its usage before cleaning that
builder; default Docker builder cleanup may not address it.

Avoid routine `docker system prune`: it also removes stopped containers and
unused networks. `system prune -a --volumes` broadens deletion further. The
[Docker pruning guide](https://docs.docker.com/engine/manage-resources/pruning/)
describes resource-specific cleanup; the installed `colima prune --help`
describes downloaded-asset cleanup.

## 6. Delete persistent storage only for an explicitly disposable project

Named PostgreSQL and Orthanc volumes contain business records, reports, audit
history and studies. A volume listed as dangling is merely unreferenced by a
container; it may be deliberately retained after `down`.

For each candidate, confirm its Compose project label, mount history and owner:

```sh
docker --context colima volume inspect <reviewed-volume-name>
docker --context colima ps -a --filter volume=<reviewed-volume-name>
```

Proceed only after an explicit operator decision to discard that exact data or
after a verified, restorable backup. If it matters, back up PostgreSQL and
Orthanc consistently using an approved backup procedure; copying a live volume
is not evidence of a usable backup. Do not use this runbook as a backup recipe.

Take down the reviewed project without volumes as in section 2. Then remove
each approved volume by exact name:

```sh
docker --context colima volume rm <reviewed-volume-name>
```

Do not use `volume prune`, `volume prune --all` or `down -v` as general storage
maintenance. Unknown anonymous volumes also require ownership review. The four
historical migration volumes noted in the presentation runbook are not blanket
cleanup targets. Never delete `.local`, fixture sources or `deploy/local/.env`
to reclaim VM space; these are host inputs with separate retention requirements.

## 7. VM disk capacity and last-resort reset

Repeat `system df -v`, VM `df -h`, host `df -h .` and `du -sh ~/.colima` after
cleanup. Freeing files inside the VM does not guarantee the same immediate drop
in macOS disk usage. Do not manually delete Colima/Lima disk images or edit
Docker's internal network/storage databases.

If container storage remains too small and macOS has sufficient space, increase
the configured `disk:` value through `colima --profile default start --edit`
after stopping the profile in a maintenance window. Existing VM disks can be
grown, not shrunk through this setting. Growing capacity does not reclaim host
space. Preserve other config values and check free space after restart.

A complete default-profile reset is a separate, destructive operator decision.
Inventory every project and verify needed backups first. On Colima 0.10.3,
`delete` without `--data` preserves runtime data; it is not a storage purge.
For an explicitly approved complete discard only:

```sh
colima delete --help
colima --profile default stop
colima --profile default delete --data
```

This removes runtime data for **all projects in the default profile** and its
profile settings. Keep confirmation enabled. Restore the reviewed profile
configuration and start the profile before rebuilding only the intended
projects. Other profiles need separate review. See
[Colima runtime deletion behavior](https://colima.run/docs/runtimes/) and the
[configuration schema](https://raw.githubusercontent.com/abiosoft/colima/main/embedded/defaults/colima.yaml)
for data retention and disk growth semantics.

## Completion check

Confirm retained projects/volumes are still present, the intended stack passes
`verify-local-topology.sh`, and the human can reach the portal in Google Chrome.
Record the exact cleanup targets, preserved data, reclaimed capacity and any
remaining blocker. No full regression or CI run is needed for operator cleanup
under the [temporary demo policy](../TEMPORARY-DEMO-POLICY.md).

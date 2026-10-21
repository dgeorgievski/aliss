# Local environment

Stage 1 runs the React portal, OHIF, F# API, Keycloak, PostgreSQL and a private
Orthanc DICOMweb archive on Apple Silicon macOS. Only deterministic synthetic
CR geometric phantoms are included; this is an engineering POC.

Use the [synthetic viewing runbook](../../docs/runbooks/synthetic-viewing.md) for
container-only startup, seeding, viewing, verification and shutdown. The
[browser portal runbook](../../docs/runbooks/browser-portal.md) retains the
predecessor workflow and developer checks.

Use the [Colima maintenance runbook](../../docs/runbooks/colima-maintenance.md)
for resource inspection, address-pool capacity, stale-network recovery and
storage cleanup with explicit data-retention boundaries.
For the registered presentation demo, `./scripts/cleanup-demo.sh` previews cleanup;
see the [presentation cleanup options](../../docs/runbooks/presentation-demo.md#cleanup-after-a-demo)
for execution, PostgreSQL/archive deletion and optional Colima shutdown.

The sole published listener is `127.0.0.1:8080`; exact portal authority
`127.0.0.1:8080` and Keycloak authority `localhost:8080` share that edge.
Orthanc has no host ports or direct edge route. Its internal imaging network
contains only the API, archive and one-shot synthetic seeder. Catalog publication
uses the database network separately. Browser image access requires the
case-scoped API path; archive credentials stay in ignored local environment.

`compose.yml` is the primary demo configuration. Optional `seed` profile services
run only through the explicit seed command. Archive and Python images use pinned
manifest digests; actual ARM64 Orthanc 1.13.0 / DICOMweb 1.24 and uncompressed
Explicit VR Little Endian CR were verified during feasibility. Compressed codecs
and arbitrary datasets are not supported by that result.

For the explicitly reviewed public-dataset radiograph with demo metadata, use the
[opt-in preparation/import and demo runbook](../../docs/runbooks/public-radiograph-demo.md).
Synthetic fixtures remain the default; the public source and derivative stay local
and are excluded from Git and Docker contexts.

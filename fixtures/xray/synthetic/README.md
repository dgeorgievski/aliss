# Synthetic CR geometric phantom

These fixtures contain no acquired medical image, patient source, external dataset,
or de-identification input. `scripts/imaging/generate.py` creates every header and
pixel using Python standard-library integer arithmetic. The fixed date and all
patient-named DICOM fields are explicit synthetic labels. No private tags exist.
The phantom contains a ramp, circular ring and asymmetric rectangular markers;
it does not resemble or represent human anatomy and is unsuitable for diagnosis.

`manifest.json` is the controlled provenance and SHA-256 inventory. Each of two
clinics has one CR study, one series and two single-frame instances. Images use
256 × 256 pixels, MONOCHROME2, unsigned 12-bit values in 16-bit words, Explicit VR
Little Endian, and orientation `[1,0,0,0,1,0]`. CR is the initial supported fixture;
this inventory makes no DX or compressed-codec compatibility claim. Study, series
and SOP identifiers are deterministic synthetic DICOM identifiers, distinct from
opaque catalog IDs and application case IDs.

The generator reproduces the exact bytes and rejects drift from the committed
manifest. Generated `.dcm` binaries remain temporary artifacts. Changing the
algorithm requires a deliberate manifest review; `--write-manifest` is a
maintainer update operation, never part of routine seed startup.

The private seeder regenerates and verifies all files, imports them using fixed
SOP identifiers, retrieves stored bytes for hash comparison, verifies metadata
and exact study/series/instance membership, then emits a transaction for catalog
publication. Repeated imports must return identical files and exact counts;
extra archive instances fail closed. A failed run removes any stale SQL output.
An interrupted initial import can be rerun; no catalog is published until all
studies pass. PostgreSQL publication is a separate step after successful seeding.
The transaction rejects conflicting catalog identities or unexpected hierarchy.

Seeder integration contract (inside the Compose network):

```text
python /workspace/scripts/imaging/seed.py --sql-output /seed/catalog.sql
psql -v ON_ERROR_STOP=1 -f /seed/catalog.sql
```

Set `ORTHANC_USERNAME` and `ORTHANC_PASSWORD_FILE` (preferred) or
`ORTHANC_PASSWORD` only in the seeder container. The only accepted archive origin
is `http://orthanc:8042`. Mount the repository at `/workspace` read-only and the
SQL output directory writable. The parent Compose/runbook owns exact container
commands, pinned Python image and database credentials. Do not print SQL output
or enable shell tracing: the artifact includes synthetic DICOM identifiers.

Focused generator and publication tests:

```text
python scripts/imaging/test_seed.py
python scripts/imaging/generate.py --output /tmp/aliss-synthetic
```

These tests cover deterministic hashes, valid explicit-VR tag boundaries,
expected pixel size/orientation, private-tag rejection, repeated seeding,
checksum/hierarchy mismatch and interruption/retry publication. Fake archive
checks are unit evidence; live Orthanc and PostgreSQL checks are separate.

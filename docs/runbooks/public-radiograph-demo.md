# One public radiograph demo

> Temporary: [demo delivery policy](../TEMPORARY-DEMO-POLICY.md). Chrome only;
> manual demo acceptance. The checks below are available diagnostics, not a
> required regression checklist. Run only those needed for the current change.

This explicit integration smoke uses a **public dataset radiograph with demo
metadata**, with unchanged real medical image pixels. Synthetic phantoms remain
the automated default. See [attribution and transformations](../../fixtures/xray/public-radiograph/ATTRIBUTION.md).

Prerequisites: Docker/Compose, the local environment/secrets from the existing
[local setup](../../deploy/local/README.md), and the checksum-locked source already
supplied locally. No host Python or DICOM package installation is required. The
first preparation builds a pinned Python image and installs pydicom 3.0.1; this
requires network access. Runtime preparation has no network and mounts only the
one source file. Never put real patient files into this workflow.

From repository root:

```sh
./scripts/start-local.sh
./scripts/seed-passwords.sh
./scripts/seed-synthetic-study.sh
./scripts/seed-public-radiograph.sh
# Repeat: same study/instance/catalog; existing cases and assignments are preserved.
./scripts/seed-public-radiograph.sh
```

The default source is the exact local path supplied for #19:

```text
data/COVID-19-AR-July132020_NBIA-manifest-30c/covid_19_ar/COVID-19-AR-16406488/2012-01-15-XR CHEST AP ONLY-24124/1001-00046/9031c87c-c0d6-4fe8-9f40-3b9ffa311eb1.dcm
```

An alternate location for the **same checksum-locked file** may be supplied as the
single quoted argument to either script. `./scripts/prepare-public-radiograph.sh`
only prepares `.local/public-radiograph/radiograph.dcm`; it does not import.
Source/output collisions, including symlink and hardlink aliases, are rejected
before preparation or stale-derivative cleanup.
The seed command prepares into an invocation-isolated temporary directory, verifies
the archive bytes/tags/hierarchy, then transactionally publishes the catalog using
the existing Compose jobs. Any failure withholds new publication; an already-ready
catalog is not automatically revoked. A failed import may leave archive bytes;
rerun reconciles the same identity. It does not create or assign cases itself.

1. Open `http://127.0.0.1:8080`. Sign in as `clinic-user-a` with the local demo
   password. Create a case selecting **Public dataset radiograph with demo metadata**.
   Record the opaque case reference. The study disappears from the creation list once used. A repeated API
   creation is rejected as a duplicate; use the original case.
2. Sign out. Sign in as `dispatcher-a`, find that case, select **Synthetic Radiologist
   A1**, and assign it.
3. Sign out. Sign in as `radiologist-a-1`; open the assigned case and **Open images**.
   OHIF retrieves through the existing case-authorized proxy. The radiograph must
   render with dark air/background and lighter dense structures for MONOCHROME1.
   Dismiss **Skip all** if the first-use tour appears. Exercise **WindowLevel**,
   **Zoom**, and **Pan** and observe visible changes. This is display testing only.
4. Sign out and sign in as `radiologist-a-2`; the case is absent from assigned work
   and cannot retrieve metadata or pixels. The explicit smoke below checks both
   routes with authenticated and anonymous negative controls.

```sh
ALISS_PUBLIC_RADIOGRAPH_SMOKE=1 ./scripts/verify-imaging-browser.sh e2e/public-radiograph.spec.ts --workers=1
./scripts/verify-imaging-browser.sh
```

Google Chrome is the sole browser target during the temporary demo policy.
A human manual Chrome demo is sufficient for acceptance; automated smoke is
available when needed for the changed behavior. No binary/screenshot or source metadata should be uploaded with evidence.

For clean-environment reproduction use a distinct `COMPOSE_PROJECT_NAME` consistently
for startup and seed commands after stopping any stack occupying the same loopback
ports. New named project volumes start empty. Never reset shared volumes. To stop
only that dedicated environment, run `COMPOSE_PROJECT_NAME=YOUR_DEMO_PROJECT
./scripts/compose-local.sh down`; dispose its named volumes only when intentionally
finished and explicitly authorized. Deleting a local derivative does **not** delete
Orthanc's persisted image or PostgreSQL's catalog/case records. The normal seed
command performs no cleanup of shared archive/business data.

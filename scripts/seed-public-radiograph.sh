#!/usr/bin/env sh
# Explicit opt-in; the clinic still creates its case and Dispatcher assigns it.
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"
./scripts/ensure-local-browser-secrets.sh
./scripts/compose-local.sh config --quiet
# Unique host directory overrides the shared seed volume in both existing jobs.
# No invocation can publish another invocation's stale SQL.
mkdir -p .local/public-radiograph
publication=$(mktemp -d "$repo_dir/.local/public-radiograph/publish.XXXXXXXX")
trap 'rm -rf "$publication"' EXIT HUP INT TERM
ALISS_RADIOGRAPH_OUTPUT_DIR="$publication" ./scripts/prepare-public-radiograph.sh "$@"
./scripts/compose-local.sh run --rm --no-deps \
  -v "$publication:/seed" \
  -v "$publication/radiograph.dcm:/fixture/radiograph.dcm:ro" \
  seed-imaging python /workspace/scripts/imaging/seed.py --sql-output /seed/catalog.sql --public-fixture /fixture
./scripts/compose-local.sh run --rm --no-deps -v "$publication:/seed:ro" publish-imaging
printf '%s\n' 'public-radiograph-catalog-ready studies=1 series=1 instances=1'

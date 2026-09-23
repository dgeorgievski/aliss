#!/usr/bin/env sh
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"
./scripts/ensure-local-browser-secrets.sh
./scripts/compose-local.sh config --quiet
# Both commands must succeed. Never execute stale SQL after a failed seed.
./scripts/compose-local.sh run --rm --no-deps seed-imaging
./scripts/compose-local.sh run --rm --no-deps publish-imaging
printf '%s\n' 'synthetic-study-catalog-ready studies=2 series=2 instances=4'

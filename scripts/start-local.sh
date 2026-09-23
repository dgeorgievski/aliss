#!/usr/bin/env sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"

./scripts/ensure-local-browser-secrets.sh
./scripts/compose-local.sh config --quiet
./scripts/compose-local.sh up --build -d
./scripts/verify-local-topology.sh
echo "local-stack-ready"

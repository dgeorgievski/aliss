#!/usr/bin/env sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"

./scripts/ensure-local-browser-secrets.sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml config --quiet
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d
./scripts/verify-local-topology.sh
echo "local-stack-ready"

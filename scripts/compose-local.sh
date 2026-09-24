#!/usr/bin/env sh
# Select Compose v2 without requiring host language runtimes.
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
if docker compose version >/dev/null 2>&1; then
  exec docker compose --env-file "$repo_dir/deploy/local/.env" -f "$repo_dir/deploy/local/compose.yml" "$@"
fi
if command -v docker-compose >/dev/null 2>&1; then
  exec docker-compose --env-file "$repo_dir/deploy/local/.env" -f "$repo_dir/deploy/local/compose.yml" "$@"
fi
echo "Docker Compose v2 is required (docker compose or standalone docker-compose)." >&2
exit 1

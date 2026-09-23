#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  restart-api) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml restart api >/dev/null ;;
  stop-idp) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml stop keycloak >/dev/null ;;
  start-idp) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml start keycloak >/dev/null ;;
  *) echo 'Unknown lifecycle operation' >&2; exit 2 ;;
esac

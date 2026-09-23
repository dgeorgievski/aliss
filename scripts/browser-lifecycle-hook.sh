#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  restart-api) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml restart api >/dev/null ;;
  stop-idp) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml stop keycloak >/dev/null ;;
  start-idp) docker compose --env-file deploy/local/.env -f deploy/local/compose.yml start keycloak >/dev/null ;;
  *) echo 'Unknown lifecycle operation' >&2; exit 2 ;;
esac
if [ "$1" != stop-idp ]; then
  if [ "$1" = restart-api ]; then
    endpoint=http://127.0.0.1:8080/health/ready
  else
    endpoint=http://localhost:8080/realms/aliss/.well-known/openid-configuration
  fi
  attempts=0
  until curl --noproxy '*' --connect-timeout 1 --max-time 2 -fsS -o /dev/null "$endpoint" 2>/dev/null; do
    attempts=$((attempts + 1))
    [ "$attempts" -lt 60 ] || { echo lifecycle-readiness-failed >&2; exit 1; }
    sleep 1
  done
fi

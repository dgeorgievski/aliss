#!/usr/bin/env sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
env_file="$repo_dir/deploy/local/.env"
tmp_file=$(mktemp "${TMPDIR:-/tmp}/aliss-local-logs.XXXXXX")
trap 'rm -f "$tmp_file"' EXIT HUP INT TERM

if [ ! -f "$env_file" ]; then
  echo "local-log-scan-failed reason=missing-env" >&2
  exit 1
fi

"$repo_dir/scripts/compose-local.sh" logs --no-color >"$tmp_file"

[ -s "$tmp_file" ] || { echo "local-log-scan-failed reason=empty-logs" >&2; exit 1; }

for key in ALISS_DEMO_PASSWORD ALISS_DB_PASSWORD ALISS_KEYCLOAK_ADMIN_PASSWORD ALISS_PORTAL_BFF_CLIENT_SECRET ALISS_CURSOR_KEY ALISS_ORTHANC_PASSWORD; do
  value=$(sed -n "s/^${key}=//p" "$env_file")
  if [ -n "$value" ] && grep -Fq -- "$value" "$tmp_file"; then
    echo "local-log-scan-failed reason=secret-value key=$key" >&2
    exit 1
  fi
done

if grep -Eiq 'authorization:[[:space:]]*bearer|aliss\.portal\.(session|csrf)=|__requestverificationtoken=' "$tmp_file"; then
  echo "local-log-scan-failed reason=credential-pattern" >&2
  exit 1
fi

echo "local-logs-clean services=postgres,migrate,migrate-imaging,keycloak,api,portal,orthanc,seed-imaging,publish-imaging"

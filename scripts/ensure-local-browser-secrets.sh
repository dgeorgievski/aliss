#!/usr/bin/env sh
set -eu

env_file=deploy/local/.env
if [ ! -f "$env_file" ]; then
  echo "Missing $env_file; copy deploy/local/.env.example and set the required local credentials." >&2
  exit 1
fi

append_secret_if_missing() {
  name=$1
  if ! grep -q "^${name}=" "$env_file"; then
    value=$(openssl rand -hex 32)
    printf '\n%s=%s\n' "$name" "$value" >>"$env_file"
  fi
}

append_secret_if_missing ALISS_PORTAL_BFF_CLIENT_SECRET
append_secret_if_missing ALISS_CURSOR_KEY
append_secret_if_missing ALISS_ORTHANC_PASSWORD
chmod 600 "$env_file"
echo "local-browser-secrets-ready"

#!/usr/bin/env sh
set -eu
if [ ! -f deploy/local/.env ]; then
  echo "Missing deploy/local/.env; copy deploy/local/.env.example and set local credentials." >&2
  exit 1
fi
set -a
. deploy/local/.env
set +a
: "${ALISS_KEYCLOAK_ADMIN_USER:?set in deploy/local/.env}"
: "${ALISS_KEYCLOAK_ADMIN_PASSWORD:?set in deploy/local/.env}"
: "${ALISS_DEMO_PASSWORD:?set in deploy/local/.env}"
compose() { ./scripts/compose-local.sh "$@"; }
attempts=0
until curl --noproxy '*' -fsS http://localhost:8080/realms/aliss/.well-known/openid-configuration >/dev/null 2>&1; do
  attempts=$((attempts + 1))
  if [ "$attempts" -ge 60 ]; then
    echo "Timed out waiting for Keycloak discovery." >&2
    exit 1
  fi
  sleep 1
done
compose exec -T keycloak /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "$ALISS_KEYCLOAK_ADMIN_USER" --password "$ALISS_KEYCLOAK_ADMIN_PASSWORD" >/dev/null
for u in clinic-user-a dispatcher-a radiologist-a-1 radiologist-a-2 administrator-a dispatcher-b radiologist-b-1 clinic-user-b clinic-user-a-2; do
  id=$(compose exec -T keycloak /opt/keycloak/bin/kcadm.sh get users -r aliss -q username="$u" -q exact=true --fields id --format csv --noquotes | tail -n 1)
  # Older preserved realms may predate the optional upload-test identities.
  [ -n "$id" ] || continue
  compose exec -T keycloak /opt/keycloak/bin/kcadm.sh set-password -r aliss --userid "$id" --new-password "$ALISS_DEMO_PASSWORD" >/dev/null
done
echo seeded-local-demo-passwords

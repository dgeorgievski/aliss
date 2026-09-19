#!/usr/bin/env sh
set -eu
: "${ALISS_KEYCLOAK_ADMIN_USER:?set in .env}"
: "${ALISS_KEYCLOAK_ADMIN_PASSWORD:?set in .env}"
: "${ALISS_DEMO_PASSWORD:?set in .env}"
docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "$ALISS_KEYCLOAK_ADMIN_USER" --password "$ALISS_KEYCLOAK_ADMIN_PASSWORD" >/dev/null
for u in clinic-user-a dispatcher-a radiologist-a-1 radiologist-a-2 administrator-a dispatcher-b radiologist-b-1; do
  id=$(docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh get users -r aliss -q username="$u" --fields id --format csv --noquotes | tail -n 1)
  docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh set-password -r aliss --userid "$id" --new-password "$ALISS_DEMO_PASSWORD" >/dev/null
done
echo seeded-local-demo-passwords

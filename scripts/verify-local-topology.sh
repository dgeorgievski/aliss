#!/usr/bin/env sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
env_file="$repo_dir/deploy/local/.env"
compose_file="$repo_dir/deploy/local/compose.yml"
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/aliss-topology.XXXXXX")
trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

fail() {
  echo "local-topology-failed check=$1" >&2
  exit 1
}

[ -f "$env_file" ] || fail missing-env
compose() { "$repo_dir/scripts/compose-local.sh" "$@"; }

compose --profile seed config --format json >"$tmp_dir/compose.json"
jq -e '
  [.services | to_entries[] as $service | ($service.value.ports // [])[] |
    {service: $service.key, host_ip: .host_ip, published: (.published | tostring), target: .target, protocol: .protocol}]
  == [{service:"portal", host_ip:"127.0.0.1", published:"8080", target:8080, protocol:"tcp"}]
' "$tmp_dir/compose.json" >/dev/null || fail published-ports

jq -e '
  .services.api.environment.Browser__PortalOrigin == "http://127.0.0.1:8080" and
  .services.api.environment.Browser__KeycloakOrigin == "http://localhost:8080" and
  .services.api.environment.Browser__PublicIssuer == "http://localhost:8080/realms/aliss" and
  .services.api.environment.Browser__InternalIssuer == "http://keycloak:8080/realms/aliss" and
  .services.keycloak.environment.KC_HOSTNAME == "http://localhost:8080"
' "$tmp_dir/compose.json" >/dev/null || fail configured-origins

jq -e '
  .networks.imaging.internal == true and
  ([.services | to_entries[] | select(.value.networks | has("imaging")) | .key] | sort)
    == ["api", "orthanc", "seed-imaging"] and
  .services.orthanc.environment.ORTHANC__DICOM_SERVER_ENABLED == "false" and
  .services.orthanc.environment.ORTHANC__AUTHENTICATION_ENABLED == "true"
' "$tmp_dir/compose.json" >/dev/null || fail private-imaging-network

attempt=0
until curl --noproxy '*' --max-time 3 -fsS http://127.0.0.1:8080/health/ready >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 20 ] || fail portal-health
  sleep 1
done

curl --noproxy '*' --max-time 5 -fsS -D "$tmp_dir/discovery.headers" \
  -o "$tmp_dir/discovery.json" -w '%{remote_ip}' \
  http://localhost:8080/realms/aliss/.well-known/openid-configuration >"$tmp_dir/peer"
[ "$(cat "$tmp_dir/peer")" = "127.0.0.1" ] || fail localhost-peer
jq -e '.issuer == "http://localhost:8080/realms/aliss"' "$tmp_dir/discovery.json" >/dev/null || fail discovery-issuer

curl --noproxy '*' --max-time 5 -fsS -D "$tmp_dir/portal.headers" \
  -o "$tmp_dir/portal.body" http://127.0.0.1:8080/ >/dev/null
if grep -Fq 'keycloak:8080' "$tmp_dir/discovery.headers" "$tmp_dir/discovery.json" "$tmp_dir/portal.headers" "$tmp_dir/portal.body"; then
  fail internal-hostname
fi

for service in keycloak api postgres orthanc; do
  container=$(compose ps -q "$service")
  [ -n "$container" ] || fail "missing-$service"
  published=$(docker inspect "$container" --format '{{json .NetworkSettings.Ports}}')
  case "$published" in
    *'HostPort'*) fail "published-$service" ;;
  esac
done

echo "local-topology-ok listener=127.0.0.1:8080 peer=127.0.0.1 issuer=http://localhost:8080/realms/aliss upstream-ports=private"

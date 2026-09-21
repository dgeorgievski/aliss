#!/usr/bin/env sh
set -eu

if [ ! -f deploy/local/.env ]; then
  echo "Missing deploy/local/.env; copy deploy/local/.env.example and set local credentials." >&2
  exit 1
fi

set -a
. deploy/local/.env
set +a
: "${ALISS_DEMO_PASSWORD:?set in deploy/local/.env}"

compose() { docker compose --env-file deploy/local/.env -f deploy/local/compose.yml "$@"; }
token() {
  curl -fsS \
    -d client_id=aliss-case-api \
    -d grant_type=password \
    --data-urlencode "username=$1" \
    --data-urlencode "password=$ALISS_DEMO_PASSWORD" \
    http://127.0.0.1:8081/realms/aliss/protocol/openid-connect/token |
    jq -er .access_token
}
request_status() {
  output=$1
  bearer=$2
  shift 2
  curl -sS -o "$output" -w '%{http_code}' -H "Authorization: Bearer $bearer" "$@"
}

tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/aliss-workflow.XXXXXX")
trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

clinic_user_token=$(token clinic-user-a)
dispatcher_token=$(token dispatcher-a)
radiologist_one_token=$(token radiologist-a-1)
radiologist_two_token=$(token radiologist-a-2)
cross_clinic_token=$(token radiologist-b-1)
synthetic_uid="2.25.999.$(date +%s).$$"

create_status=$(request_status "$tmp_dir/create.json" "$clinic_user_token" \
  -H 'Content-Type: application/json' \
  -d "{\"studyUid\":\"$synthetic_uid\"}" \
  http://127.0.0.1:8080/api/cases)
[ "$create_status" = 201 ]
case_id=$(jq -er .caseId "$tmp_dir/create.json")

list_status=$(request_status "$tmp_dir/list.json" "$dispatcher_token" \
  'http://127.0.0.1:8080/api/cases?state=awaiting-assignment')
[ "$list_status" = 200 ]
jq -e --arg case_id "$case_id" 'any(.[]; (.caseId | tostring) == $case_id)' "$tmp_dir/list.json" >/dev/null

assign() {
  assignee=$1
  result_file=$2
  body_file=$3
  request_status "$body_file" "$dispatcher_token" \
    -X PUT \
    -H 'Content-Type: application/json' \
    -H 'If-Match: "1"' \
    -d "{\"radiologistSubjectId\":\"$assignee\"}" \
    "http://127.0.0.1:8080/api/cases/$case_id/assignment" >"$result_file"
}

assign 10000000-0000-0000-0000-000000000001 "$tmp_dir/status-one" "$tmp_dir/assign-one.json" &
pid_one=$!
assign 10000000-0000-0000-0000-000000000002 "$tmp_dir/status-two" "$tmp_dir/assign-two.json" &
pid_two=$!
wait "$pid_one"
wait "$pid_two"

status_one=$(cat "$tmp_dir/status-one")
status_two=$(cat "$tmp_dir/status-two")
statuses=$(printf '%s\n%s\n' "$status_one" "$status_two" | sort | tr '\n' ' ')
[ "$statuses" = "204 409 " ]

if [ "$status_one" = 204 ]; then
  assigned_token=$radiologist_one_token
  other_token=$radiologist_two_token
else
  assigned_token=$radiologist_two_token
  other_token=$radiologist_one_token
fi

assigned_status=$(request_status "$tmp_dir/assigned.json" "$assigned_token" \
  "http://127.0.0.1:8080/api/cases/$case_id")
other_status=$(request_status "$tmp_dir/other.json" "$other_token" \
  "http://127.0.0.1:8080/api/cases/$case_id")
cross_status=$(request_status "$tmp_dir/cross.json" "$cross_clinic_token" \
  "http://127.0.0.1:8080/api/cases/$case_id")
missing_status=$(request_status "$tmp_dir/missing.json" "$cross_clinic_token" \
  http://127.0.0.1:8080/api/cases/00000000-0000-0000-0000-000000000099)
[ "$assigned_status" = 200 ]
[ "$other_status" = 403 ]
[ "$cross_status" = 404 ]
[ "$missing_status" = 404 ]
jq -S '{title,status,code}' "$tmp_dir/cross.json" >"$tmp_dir/cross-normalized.json"
jq -S '{title,status,code}' "$tmp_dir/missing.json" >"$tmp_dir/missing-normalized.json"
cmp -s "$tmp_dir/cross-normalized.json" "$tmp_dir/missing-normalized.json"

audit_count=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc \
  "select count(*) from audit_events where case_id='$case_id' and action in ('case.created','case.assigned') and outcome='success';")
[ "$audit_count" = 2 ]

compose logs api >"$tmp_dir/api.log"
if grep -Fq "$synthetic_uid" "$tmp_dir/api.log"; then
  echo "Synthetic Study UID leaked into API logs." >&2
  exit 1
fi
for bearer in "$clinic_user_token" "$dispatcher_token" "$radiologist_one_token" "$radiologist_two_token" "$cross_clinic_token"; do
  if grep -Fq "$bearer" "$tmp_dir/api.log"; then
    echo "Bearer token leaked into API logs." >&2
    exit 1
  fi
done

echo "workflow-ok create=201 list=200 assignment=$statuses assigned=200 other=403 cross=404 missing=404 audits=2 logs=clean"

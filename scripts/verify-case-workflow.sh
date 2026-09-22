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
assert_problem() {
  response_file=$1
  expected_status=$2
  expected_code=$3
  jq -e --argjson expected_status "$expected_status" --arg expected_code "$expected_code" '
    .status == $expected_status and
    .title == "Request could not be completed" and
    .code == $expected_code and
    (.correlationId | type == "string" and length > 0) and
    (has("detail") | not)
  ' "$response_file" >/dev/null
}
wait_for_http() {
  description=$1
  url=$2
  attempts=0
  until curl -fsS "$url" >/dev/null 2>&1; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 60 ]; then
      echo "Timed out waiting for $description." >&2
      return 1
    fi
    sleep 1
  done
}

tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/aliss-workflow.XXXXXX")
trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

wait_for_http "case API readiness" http://127.0.0.1:8080/health/ready
wait_for_http "Keycloak discovery" http://127.0.0.1:8081/realms/aliss/.well-known/openid-configuration

clinic_user_token=$(token clinic-user-a)
dispatcher_token=$(token dispatcher-a)
administrator_token=$(token administrator-a)
radiologist_one_token=$(token radiologist-a-1)
radiologist_two_token=$(token radiologist-a-2)
cross_clinic_dispatcher_token=$(token dispatcher-b)
cross_clinic_token=$(token radiologist-b-1)
synthetic_uid="2.25.999.$(date +%s).$$"
invalid_uid="2.25.0999.$(date +%s).$$"

cases_before=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc "select count(*) from cases;")
audits_before=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc "select count(*) from audit_events;")

authentication_status=$(request_status "$tmp_dir/authentication.json" "not-a-jwt" \
  -H 'Content-Type: application/json' \
  -d "{\"studyUid\":\"$synthetic_uid\"}" \
  http://127.0.0.1:8080/api/cases)
authorization_status=$(request_status "$tmp_dir/authorization.json" "$dispatcher_token" \
  -H 'Content-Type: application/json' \
  -d "{\"studyUid\":\"$synthetic_uid\"}" \
  http://127.0.0.1:8080/api/cases)
invalid_uid_status=$(request_status "$tmp_dir/invalid-uid.json" "$clinic_user_token" \
  -H 'Content-Type: application/json' \
  -d "{\"studyUid\":\"$invalid_uid\"}" \
  http://127.0.0.1:8080/api/cases)
[ "$authentication_status" = 401 ]
[ "$authorization_status" = 403 ]
[ "$invalid_uid_status" = 400 ]
assert_problem "$tmp_dir/authentication.json" 401 invalid-identity
assert_problem "$tmp_dir/authorization.json" 403 forbidden
assert_problem "$tmp_dir/invalid-uid.json" 400 invalid-study-uid
if grep -Fq "$invalid_uid" "$tmp_dir/invalid-uid.json"; then
  echo "Invalid Study UID leaked into the error response." >&2
  exit 1
fi
[ "$(compose exec -T postgres psql -U aliss_app -d aliss -Atc "select count(*) from cases;")" = "$cases_before" ]
[ "$(compose exec -T postgres psql -U aliss_app -d aliss -Atc "select count(*) from audit_events;")" = "$audits_before" ]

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

cross_list_status=$(request_status "$tmp_dir/cross-list.json" "$cross_clinic_dispatcher_token" \
  'http://127.0.0.1:8080/api/cases?state=awaiting-assignment')
[ "$cross_list_status" = 200 ]
jq -e --arg case_id "$case_id" 'all(.[]; (.caseId | tostring) != $case_id)' "$tmp_dir/cross-list.json" >/dev/null

missing_precondition_status=$(request_status "$tmp_dir/missing-precondition.json" "$dispatcher_token" \
  -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"radiologistSubjectId":"10000000-0000-0000-0000-000000000001"}' \
  "http://127.0.0.1:8080/api/cases/$case_id/assignment")
malformed_precondition_status=$(request_status "$tmp_dir/malformed-precondition.json" "$dispatcher_token" \
  -X PUT \
  -H 'Content-Type: application/json' \
  -H 'If-Match: malformed' \
  -d '{"radiologistSubjectId":"10000000-0000-0000-0000-000000000001"}' \
  "http://127.0.0.1:8080/api/cases/$case_id/assignment")
administrator_status=$(request_status "$tmp_dir/administrator.json" "$administrator_token" \
  -X PUT \
  -H 'Content-Type: application/json' \
  -H 'If-Match: "1"' \
  -d '{"radiologistSubjectId":"10000000-0000-0000-0000-000000000001"}' \
  "http://127.0.0.1:8080/api/cases/$case_id/assignment")
cross_assignment_status=$(request_status "$tmp_dir/cross-assignment.json" "$cross_clinic_dispatcher_token" \
  -X PUT \
  -H 'Content-Type: application/json' \
  -H 'If-Match: "1"' \
  -d '{"radiologistSubjectId":"20000000-0000-0000-0000-000000000001"}' \
  "http://127.0.0.1:8080/api/cases/$case_id/assignment")
[ "$missing_precondition_status" = 428 ]
[ "$malformed_precondition_status" = 400 ]
[ "$administrator_status" = 403 ]
[ "$cross_assignment_status" = 404 ]
[ "$(compose exec -T postgres psql -U aliss_app -d aliss -Atc "select state || '|' || version from cases where case_id='$case_id';")" = "awaiting_assignment|1" ]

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
  assigned_subject=10000000-0000-0000-0000-000000000001
else
  assigned_token=$radiologist_two_token
  other_token=$radiologist_one_token
  assigned_subject=10000000-0000-0000-0000-000000000002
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

final_case=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc \
  "select assigned_radiologist_subject_id || '|' || version from cases where case_id='$case_id' and state='assigned';")
[ "$final_case" = "$assigned_subject|2" ]
created_audit_count=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc \
  "select count(*) from audit_events where case_id='$case_id' and action='case.created' and outcome='success' and case_version=1;")
assigned_audit_count=$(compose exec -T postgres psql -U aliss_app -d aliss -Atc \
  "select count(*) from audit_events where case_id='$case_id' and action='case.assigned' and outcome='success' and case_version=2;")
[ "$created_audit_count" = 1 ]
[ "$assigned_audit_count" = 1 ]

compose logs >"$tmp_dir/compose.log"
if grep -Fq "$synthetic_uid" "$tmp_dir/compose.log" || grep -Fq "$invalid_uid" "$tmp_dir/compose.log"; then
  echo "Synthetic Study UID leaked into container logs." >&2
  exit 1
fi
for bearer in "$clinic_user_token" "$dispatcher_token" "$administrator_token" "$radiologist_one_token" "$radiologist_two_token" "$cross_clinic_dispatcher_token" "$cross_clinic_token"; do
  if grep -Fq "$bearer" "$tmp_dir/compose.log"; then
    echo "Bearer token leaked into container logs." >&2
    exit 1
  fi
done

echo "workflow-ok auth=401 forbidden=403 invalid-uid=400 create=201 list=200 cross-list=200 preconditions=428/400 administrator=403 cross-assign=404 assignment=$statuses final-version=2 assigned=200 other=403 cross=404 missing=404 audits=1/1 logs=clean"

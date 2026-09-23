#!/usr/bin/env sh
set -eu

base=http://127.0.0.1:8080
idp=http://localhost:8080
compose() { docker compose --env-file deploy/local/.env -f deploy/local/compose.yml "$@"; }
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/aliss-browser-security.XXXXXX")
trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

fail() {
  echo "browser-security-failed check=$1" >&2
  exit 1
}

assert_policy_file() {
  header_file=$1
  expected=$2
  count=$(awk 'tolower($1) == "referrer-policy:" { count++ } END { print count+0 }' "$header_file")
  [ "$count" = 1 ] || fail "referrer-policy-count-$expected-$(basename "$header_file")"
  value=$(awk 'tolower($1) == "referrer-policy:" { gsub("\\r", ""); sub(/^[^:]+:[[:space:]]*/, ""); print }' "$header_file")
  [ "$value" = "$expected" ] || fail "referrer-policy-value-$expected-$(basename "$header_file")"
}

capture_policy() {
  name=$1
  expected=$2
  shift 2
  curl --noproxy '*' -sS -D "$tmp_dir/$name.headers" -o "$tmp_dir/$name.body" "$@"
  assert_policy_file "$tmp_dir/$name.headers" "$expected"
}

bootstrap() {
  jar=$1
  body=$2
  headers=$3
  curl --noproxy '*' -fsS -c "$jar" -D "$headers" "$base/auth/session" >"$body"
}

bootstrap "$tmp_dir/one.cookies" "$tmp_dir/one.json" "$tmp_dir/one.headers"
bootstrap "$tmp_dir/two.cookies" "$tmp_dir/two.json" "$tmp_dir/two.headers"
assert_policy_file "$tmp_dir/one.headers" no-referrer
token_one=$(jq -er .antiforgeryToken "$tmp_dir/one.json")
token_two=$(jq -er .antiforgeryToken "$tmp_dir/two.json")

for route in / /create /dispatch /assigned /cases/opaque-case-id /no-workflow /signed-out /error /unknown-spa-route; do
  safe_name=$(printf '%s' "$route" | tr '/-' '__')
  capture_policy "document-$safe_name" same-origin -H 'Accept: text/html' "$base$route"
done
grep -Fq '<meta name="referrer" content="same-origin"' "$tmp_dir/document-_.body" || fail document-meta-policy
asset_path=$(sed -n 's/.*src="\([^"?]*\/assets\/[^"?]*\.js\)".*/\1/p' "$tmp_dir/document-_.body" | head -n 1)
[ -n "$asset_path" ] || fail asset-path
capture_policy asset no-referrer "$base$asset_path"
capture_policy missing-asset no-referrer "$base/assets/missing.js"
capture_policy method-error no-referrer -X POST "$base/index.html"
capture_policy health no-referrer "$base/health/ready"
capture_policy api-error no-referrer "$base/api/cases"
capture_policy bff-error no-referrer "$base/bff/cases"
capture_policy callback-error no-referrer "$base/signin-oidc?code=header-code-canary-13&state=header-state-canary-13"
capture_policy signout-callback no-referrer "$base/signout-callback-oidc"
capture_policy default-error no-referrer -H 'Host: rejected.invalid:8080' "$base/"

grep -Eiq '^set-cookie: aliss\.portal\.csrf=.*path=/; samesite=strict; httponly' "$tmp_dir/one.headers" || fail csrf-cookie
if grep -Eiq '^set-cookie: .*domain=' "$tmp_dir/one.headers"; then fail cookie-domain; fi

missing_origin=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "__RequestVerificationToken=$token_one" \
  --data-urlencode 'returnUrl=/' "$base/auth/login")
[ "$missing_origin" = 403 ] || fail missing-origin

for origin in null http://localhost:8080 https://foreign.invalid malformed; do
  status=$(curl --noproxy '*' -sS -D "$tmp_dir/origin.headers" -o "$tmp_dir/origin.json" -w '%{http_code}' \
    -b "$tmp_dir/one.cookies" -H "Origin: $origin" \
    --data-urlencode "__RequestVerificationToken=$token_one" --data-urlencode 'returnUrl=/' "$base/auth/login")
  [ "$status" = 403 ] || fail invalid-origin
  assert_policy_file "$tmp_dir/origin.headers" no-referrer
  jq -e '.code == "csrf-rejected" and .status == 403' "$tmp_dir/origin.json" >/dev/null || fail origin-error-shape
done

cross_session=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Origin: http://127.0.0.1:8080' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "__RequestVerificationToken=$token_two" \
  --data-urlencode 'returnUrl=/' "$base/auth/login")
[ "$cross_session" = 403 ] || fail cross-session

invalid_return=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Origin: http://127.0.0.1:8080' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "__RequestVerificationToken=$token_one" \
  --data-urlencode 'returnUrl=//example.invalid/' "$base/auth/login")
[ "$invalid_return" = 400 ] || fail invalid-return

wrong_content=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Origin: http://127.0.0.1:8080' \
  -H 'Content-Type: application/json' \
  --data '{}' "$base/auth/login")
[ "$wrong_content" = 403 ] || fail wrong-content-type

valid_login=$(curl --noproxy '*' -sS -o /dev/null -D "$tmp_dir/login.headers" -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Origin: http://127.0.0.1:8080' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -H 'Forwarded: host=attacker.invalid;proto=https' \
  -H 'X-Forwarded-Host: attacker.invalid' \
  --data-urlencode "__RequestVerificationToken=$token_one" \
  --data-urlencode 'returnUrl=/' "$base/auth/login")
[ "$valid_login" = 302 ] || fail valid-login
assert_policy_file "$tmp_dir/login.headers" no-referrer
grep -Eiq '^location: http://localhost:8080/realms/aliss/protocol/openid-connect/auth\?' "$tmp_dir/login.headers" || fail public-location
if grep -Fq 'keycloak:8080' "$tmp_dir/login.headers"; then fail internal-location; fi
grep -Eiq '^set-cookie: aliss\.oidc\.corr\..*path=/signin-oidc;.*samesite=lax;.*httponly' "$tmp_dir/login.headers" || fail correlation-cookie
grep -Eiq '^set-cookie: aliss\.oidc\.nonce\..*path=/signin-oidc;.*samesite=lax;.*httponly' "$tmp_dir/login.headers" || fail nonce-cookie

host_rejection=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -H 'Host: attacker.invalid' "$base/auth/session")
[ "$host_rejection" = 400 ] || fail hostile-host

for authority in \
  '127.0.0.1' \
  '127.0.0.1:8081' \
  'LOCALHOST:8080' \
  'localhost' \
  'localhost.:8080' \
  'attackerlocalhost:8080' \
  'idp.localhost:8080' \
  '[::1]:8080'; do
  alternate_host=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -H "Host: $authority" "$base/")
  [ "$alternate_host" = 400 ] || fail alternate-host
done

printf 'GET / HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nHost: localhost:8080\r\nConnection: close\r\n\r\n' \
  | nc 127.0.0.1 8080 >"$tmp_dir/duplicate-host.response"
grep -Eq '^HTTP/1\.[01] 400 ' "$tmp_dir/duplicate-host.response" || fail duplicate-host
assert_policy_file "$tmp_dir/duplicate-host.response" no-referrer

printf 'GET http://localhost:8080/realms/aliss/ HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nConnection: close\r\n\r\n' \
  | nc 127.0.0.1 8080 >"$tmp_dir/absolute-form.response"
grep -Eq '^HTTP/1\.[01] 400 ' "$tmp_dir/absolute-form.response" || fail absolute-form
assert_policy_file "$tmp_dir/absolute-form.response" no-referrer

portal_to_idp=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' "$base/realms/aliss/.well-known/openid-configuration")
[ "$portal_to_idp" = 404 ] || fail portal-to-idp

idp_to_portal=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' "$idp/auth/session")
[ "$idp_to_portal" = 404 ] || fail idp-to-portal

curl --noproxy '*' -fsS "$idp/realms/aliss/.well-known/openid-configuration" >"$tmp_dir/discovery.json"
jq -e '.issuer == "http://localhost:8080/realms/aliss"' "$tmp_dir/discovery.json" >/dev/null || fail discovery-issuer
if grep -Fq 'keycloak:8080' "$tmp_dir/discovery.json"; then fail internal-discovery; fi

cookie_canary='portal-cookie-routing-canary-13'
cookie_rejection=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' \
  -H "Cookie: aliss.portal.session=$cookie_canary" \
  "$idp/realms/aliss/.well-known/openid-configuration?cookie-rejection-canary-13")
[ "$cookie_rejection" = 400 ] || fail portal-cookie-to-idp

curl --noproxy '*' -sS -o /dev/null -H 'Host: rejected.invalid:8080' "$base/?default-host-query-canary-13" || true
curl --noproxy '*' -sS -o /dev/null "$base/signin-oidc?code=callback-code-canary-13&state=callback-state-canary-13" || true
compose logs --no-color >"$tmp_dir/compose.logs"
[ -s "$tmp_dir/compose.logs" ] || fail empty-logs
for canary in "$cookie_canary" cookie-rejection-canary-13 default-host-query-canary-13 callback-code-canary-13 callback-state-canary-13; do
  if grep -Fq "$canary" "$tmp_dir/compose.logs"; then fail log-canary; fi
done

cookie_to_api=$(curl --noproxy '*' -sS -o "$tmp_dir/api.json" -w '%{http_code}' -b "$tmp_dir/one.cookies" "$base/api/cases")
[ "$cookie_to_api" = 401 ] || fail cookie-to-api
jq -e '.code == "invalid-identity" and .status == 401' "$tmp_dir/api.json" >/dev/null || fail api-error-shape

bearer_to_bff=$(curl --noproxy '*' -sS -o "$tmp_dir/bff.json" -w '%{http_code}' -H 'Authorization: Bearer synthetic-not-a-token' "$base/bff/cases")
[ "$bearer_to_bff" = 401 ] || fail bearer-to-bff
jq -e '.code == "session-expired" and .status == 401' "$tmp_dir/bff.json" >/dev/null || fail bff-error-shape

echo "browser-security-ok csrf=403 cross-session=403 content-type=403 return-url=400 challenge=302 host-matrix=400 duplicate-host=400 absolute-form=400 cross-vhost=404/404 cookie-rejection=400 issuer=exact referrer-policy=exact logs=clean scheme-api=401 scheme-bff=401 cookies=host-only"

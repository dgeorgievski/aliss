#!/usr/bin/env sh
set -eu

base=http://127.0.0.1:8080
tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/aliss-browser-security.XXXXXX")
trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

fail() {
  echo "browser-security-failed check=$1" >&2
  exit 1
}

bootstrap() {
  jar=$1
  body=$2
  headers=$3
  curl --noproxy '*' -fsS -c "$jar" -D "$headers" "$base/auth/session" >"$body"
}

bootstrap "$tmp_dir/one.cookies" "$tmp_dir/one.json" "$tmp_dir/one.headers"
bootstrap "$tmp_dir/two.cookies" "$tmp_dir/two.json" "$tmp_dir/two.headers"
token_one=$(jq -er .antiforgeryToken "$tmp_dir/one.json")
token_two=$(jq -er .antiforgeryToken "$tmp_dir/two.json")

grep -Eiq '^set-cookie: aliss\.portal\.csrf=.*path=/; samesite=strict; httponly' "$tmp_dir/one.headers" || fail csrf-cookie
if grep -Eiq '^set-cookie: .*domain=' "$tmp_dir/one.headers"; then fail cookie-domain; fi

missing_origin=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -b "$tmp_dir/one.cookies" -X POST \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode "__RequestVerificationToken=$token_one" \
  --data-urlencode 'returnUrl=/' "$base/auth/login")
[ "$missing_origin" = 403 ] || fail missing-origin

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
grep -Eiq '^location: http://127\.0\.0\.2:8081/realms/aliss/protocol/openid-connect/auth\?' "$tmp_dir/login.headers" || fail public-location
if grep -Fq 'keycloak:8080' "$tmp_dir/login.headers"; then fail internal-location; fi
grep -Eiq '^set-cookie: aliss\.oidc\.corr\..*path=/signin-oidc;.*samesite=lax;.*httponly' "$tmp_dir/login.headers" || fail correlation-cookie
grep -Eiq '^set-cookie: aliss\.oidc\.nonce\..*path=/signin-oidc;.*samesite=lax;.*httponly' "$tmp_dir/login.headers" || fail nonce-cookie

host_rejection=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -H 'Host: attacker.invalid' "$base/auth/session")
[ "$host_rejection" = 400 ] || fail hostile-host

cookie_to_api=$(curl --noproxy '*' -sS -o "$tmp_dir/api.json" -w '%{http_code}' -b "$tmp_dir/one.cookies" "$base/api/cases")
[ "$cookie_to_api" = 401 ] || fail cookie-to-api
jq -e '.code == "invalid-identity" and .status == 401' "$tmp_dir/api.json" >/dev/null || fail api-error-shape

bearer_to_bff=$(curl --noproxy '*' -sS -o "$tmp_dir/bff.json" -w '%{http_code}' -H 'Authorization: Bearer synthetic-not-a-token' "$base/bff/cases")
[ "$bearer_to_bff" = 401 ] || fail bearer-to-bff
jq -e '.code == "session-expired" and .status == 401' "$tmp_dir/bff.json" >/dev/null || fail bff-error-shape

echo "browser-security-ok csrf=403 cross-session=403 content-type=403 return-url=400 challenge=302 host=400 scheme-api=401 scheme-bff=401 cookies=host-only"

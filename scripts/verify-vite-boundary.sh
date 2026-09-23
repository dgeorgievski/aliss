#!/usr/bin/env sh
set -eu
base=http://127.0.0.1:5173
active=${ALISS_ACTIVE_PORTAL_ORIGIN:-http://127.0.0.1:5173}
case "$active" in http://127.0.0.1:8080|http://127.0.0.1:5173) ;; *) exit 2 ;; esac
work=$(mktemp -d "${TMPDIR:-/tmp}/aliss-vite-boundary.XXXXXX")
trap 'rm -rf "$work"' EXIT HUP INT TERM
fail() { echo "vite-boundary-failed check=$1" >&2; exit 1; }
curl --noproxy '*' -fsS -c "$work/cookies" "$base/auth/session" > "$work/session"
token=$(jq -er .antiforgeryToken "$work/session")
for origin in missing null http://localhost:8080 https://foreign.invalid http://127.0.0.1:8080 http://127.0.0.1:5173; do
  expected=403
  [ "$origin" != "$active" ] || expected=302
  if [ "$origin" = missing ]; then origin_header='Origin:'; else origin_header="Origin: $origin"; fi
  status=$(curl --noproxy '*' -sS -o /dev/null -D "$work/headers" -w '%{http_code}' -b "$work/cookies" \
    -H "$origin_header" -H 'Forwarded: host=attacker.invalid;proto=https' \
    -H 'X-Forwarded-Host: attacker.invalid' \
    --data-urlencode "__RequestVerificationToken=$token" --data-urlencode 'returnUrl=/' "$base/auth/login")
  [ "$status" = "$expected" ] || fail original-origin
  if [ "$status" = 302 ]; then
    EXPECTED_ORIGIN="$active" python3 - "$work/headers" <<'PY'
import os,sys,urllib.parse
headers=open(sys.argv[1]).read().splitlines()
location=next(line.split(':',1)[1].strip() for line in headers if line.lower().startswith('location:'))
query=urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)
assert query['redirect_uri']==[os.environ['EXPECTED_ORIGIN']+'/signin-oidc']
assert query['prompt']==['login']
PY
  fi
done
for host in localhost:5173 127.0.0.1 127.0.0.1:8080 foreign.invalid; do
  status=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' -H "Host: $host" "$base/")
  expected_host=400
  # Vite rejects unlisted DNS hosts before plugin middleware; retain its guard.
  [ "$host" != foreign.invalid ] || expected_host=403
  [ "$status" = "$expected_host" ] || fail raw-host
done
printf 'GET http://localhost:8080/realms/aliss/ HTTP/1.1\r\nHost: 127.0.0.1:5173\r\nConnection: close\r\n\r\n' \
  | nc 127.0.0.1 5173 > "$work/absolute"
grep -Eq '^HTTP/1\.[01] 400 ' "$work/absolute" || fail absolute-form
curl --noproxy '*' -fsS -D "$work/document" -o /dev/null "$base/"
grep -Fq "form-action 'self' http://localhost:8080;" "$work/document" || fail form-action
grep -Eiq '^Referrer-Policy: same-origin' "$work/document" || fail document-referrer
echo 'vite-boundary-ok raw-host=400/403 absolute-form=400 original-origin=exact callback=configured csp=exact'

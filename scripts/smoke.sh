#!/usr/bin/env sh
set -eu
curl --noproxy '*' -fsS http://127.0.0.1:8080/health/live >/dev/null
curl --noproxy '*' -fsS http://127.0.0.1:8080/health/ready >/dev/null
echo health-ok

#!/usr/bin/env sh
# Local reproducibility fallback when registry DNS is unavailable. No pulling,
# publication, deployment or credentials; requires the recorded cached images.
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/../../.." && pwd)
cd "$repo_dir"
work=$(mktemp -d "${TMPDIR:-/tmp}/aliss13-rebuild.XXXXXX")
trap 'rm -rf "$work"' EXIT HUP INT TERM
api_base=sha256:06f3c1a9ce2727956e418a2e1232da5a31efbdc35f511c174a29b0baf86df049
portal_base=sha256:3a1e6c686e081f7d2e8d296b2c86a8af30727a5703f88235261fbbd8e251097d
docker image inspect "$api_base" "$portal_base" --format '{{.Id}} {{.Os}}/{{.Architecture}}'
dotnet publish services/case-api/src/Aliss.CaseApi/Aliss.CaseApi.fsproj -c Release -r linux-arm64 --self-contained false -o "$work/publish"
npm run build --prefix apps/portal-web
cp -R apps/portal-web/dist "$work/dist"
cp apps/portal-web/nginx.conf "$work/nginx.conf"
cat > "$work/api.Dockerfile" <<DOCKERFILE
FROM $api_base
USER root
RUN rm -rf /app/*
COPY publish/ /app/
USER \$APP_UID
DOCKERFILE
cat > "$work/portal.Dockerfile" <<DOCKERFILE
FROM $portal_base
USER root
RUN rm -rf /usr/share/nginx/html/*
COPY nginx.conf /etc/nginx/nginx.conf
COPY dist/ /usr/share/nginx/html/
USER 101
DOCKERFILE
docker build --pull=false -f "$work/api.Dockerfile" -t aliss13-remediation-api:local "$work"
docker build --pull=false -f "$work/portal.Dockerfile" -t aliss13-remediation-portal:local "$work"

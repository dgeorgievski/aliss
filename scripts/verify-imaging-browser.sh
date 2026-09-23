#!/usr/bin/env sh
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"
ALISS_DEMO_PASSWORD=$(sed -n 's/^ALISS_DEMO_PASSWORD=//p' deploy/local/.env)
: "${ALISS_DEMO_PASSWORD:?set in deploy/local/.env}"
export ALISS_DEMO_PASSWORD
cd apps/portal-web
if [ "$#" -eq 0 ]; then
  set -- e2e/imaging-workflow.spec.ts e2e/imaging-inflight.spec.ts e2e/imaging-isolation.spec.ts --workers=1
fi
exec npm run test:e2e -- "$@"

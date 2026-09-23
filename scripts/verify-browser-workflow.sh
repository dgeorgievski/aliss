#!/usr/bin/env sh
set -eu

if [ ! -f deploy/local/.env ]; then
  echo "Missing deploy/local/.env; copy deploy/local/.env.example and set local credentials." >&2
  exit 1
fi

ALISS_DEMO_PASSWORD=$(sed -n 's/^ALISS_DEMO_PASSWORD=//p' deploy/local/.env)
: "${ALISS_DEMO_PASSWORD:?set in deploy/local/.env}"
export ALISS_DEMO_PASSWORD

(
  cd apps/portal-web
  npm run test:e2e -- e2e/authenticated-workflow.spec.ts e2e/session-lifecycle.spec.ts --workers=1
)

echo browser-workflow-ok browsers=chromium,firefox,webkit roles=clinic,dispatcher,administrator,radiologist tenant-isolation=verified cookies=isolated

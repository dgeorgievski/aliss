#!/usr/bin/env sh
# Dedicated reporting verification only. Retains synthetic cases and finalized reports.
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"
case "${COMPOSE_PROJECT_NAME:-}" in
  aliss27-qas-*|aliss27-rehearsal-*) ;;
  *) echo 'Set COMPOSE_PROJECT_NAME to a dedicated aliss27-qas-* or aliss27-rehearsal-* environment.' >&2; exit 1;;
esac
ALISS_REPORT_CASE_ID=$(uuidgen | tr '[:upper:]' '[:lower:]')
export ALISS_REPORT_CASE_ID
# UUID is generated locally, validated before embedding in SQL; no external text.
case "$ALISS_REPORT_CASE_ID" in *[!a-f0-9-]*|'') exit 1;; esac
report_study_uid=$(node -e 'process.stdout.write("2.25." + BigInt("0x" + process.env.ALISS_REPORT_CASE_ID.replaceAll("-", "")))')
./scripts/compose-local.sh exec -T postgres psql -U aliss_app -d aliss -At --set ON_ERROR_STOP=1 <<SQL >/dev/null
insert into cases(case_id,clinic_id,study_uid,state,assigned_radiologist_subject_id,created_by_subject_id,version)
values ('$ALISS_REPORT_CASE_ID','clinic-a','$report_study_uid','assigned','10000000-0000-0000-0000-000000000001','synthetic-report-browser',1);
SQL
exec ./scripts/verify-imaging-browser.sh e2e/reporting.spec.ts --project=chrome --workers=1

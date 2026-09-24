#!/usr/bin/env sh
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$repo_dir"
source=${1:-"$repo_dir/data/COVID-19-AR-July132020_NBIA-manifest-30c/covid_19_ar/COVID-19-AR-16406488/2012-01-15-XR CHEST AP ONLY-24124/1001-00046/9031c87c-c0d6-4fe8-9f40-3b9ffa311eb1.dcm"}
# Resolve only its parent; mount exactly one source file, never the dataset directory.
source_dir=$(CDPATH= cd -- "$(dirname "$source")" && pwd)
source="$source_dir/$(basename "$source")"
[ -f "$source" ] || { echo 'Reviewed source file required' >&2; exit 1; }
output_dir=${ALISS_RADIOGRAPH_OUTPUT_DIR:-"$repo_dir/.local/public-radiograph"}
mkdir -p "$output_dir"
output_dir=$(CDPATH= cd -- "$output_dir" && pwd -P)
# Compare filesystem identity before any cleanup or Docker operation. -ef follows
# symlinks and catches hardlinks as well as aliases through parent directories.
if [ "$source" -ef "$output_dir/radiograph.dcm" ]; then
  echo 'Source and derivative must be separate files' >&2
  exit 1
fi
# Only the guarded Python preparation may remove a stale derivative.
docker build -t aliss-radiograph-preparer:1 -f scripts/imaging/prepare.Dockerfile scripts/imaging
docker run --rm --network none --read-only --tmpfs /tmp \
  --mount "type=bind,src=$source,dst=/input/source.dcm,readonly" \
  --mount "type=bind,src=$output_dir,dst=/output" \
  --mount "type=bind,src=$repo_dir/fixtures/xray/public-radiograph,dst=/workspace/fixtures/xray/public-radiograph,readonly" \
  aliss-radiograph-preparer:1 --source /input/source.dcm --output /output/radiograph.dcm

#!/usr/bin/env bash
# Playwright smoke tests split into shards that CI runs on parallel runners.
# SwiftShader renders a frame every second or two, so one runner took ~15 min
# for everything; each shard here runs at most ~2 min of tests (balanced by
# measured time; the longest single tests, the gaze sweep and the film() short,
# take ~1.5-1.8 min each and get a shard of their own).
#
#   scripts/e2e-shards.sh list        # shard names, one per line
#   scripts/e2e-shards.sh <shard>     # run one shard (needs the built apps)
#   scripts/e2e-shards.sh check       # fail unless the shards cover every test exactly once
#   scripts/e2e-shards.sh all         # run every shard in turn (local use)
#
# Shards that split one project use --grep / --grep-invert on the same
# pattern, so a newly added test always lands in exactly one shard.
set -euo pipefail
cd "$(dirname "$0")/.."

SHARDS=(
  playground-webgpu-renders playground-webgpu-film playground-webgpu-xr-morph playground-webgpu-assets playground-webgpu-svg playground-webgpu-rest
  playground-webgl2-renders playground-webgl2-patches playground-webgl2-gaze-lr playground-webgl2-gaze-ud playground-webgl2-gaze-tl-tr playground-webgl2-gaze-bl-br
  playground-webgl2-morph playground-webgl2-physics playground-webgl2-svg playground-webgl2-stylised playground-webgl2-rest
  city-drive city-phone city-webgl2 city-webgpu
)

# Each project's "rest" shard runs whatever the named shards above it don't
# (--grep-invert on the union of their patterns), so a new test always runs.
# Playwright matches these case-insensitively against the full title.
GPU_RENDERS="playground renders"
GPU_FILM="film\(\) short"
GPU_XR_MORPH="webxr|morph targets|metallic-roughness"
GPU_ASSETS="physics|texture map|as patches|glTF model"
GPU_SVG="SVG|stylised|pointer hover"
GL2_RENDERS="playground renders"
GL2_PATCHES="patches|texture"
# The Mona Lisa gaze sweep is four tests of two directions each (plus a check
# that the four cover all 8); each gets a runner of its own.
GL2_GAZE="mona lisa"
GL2_GAZE_LR="mona lisa \(L R\)|mona lisa: the directions"
GL2_GAZE_UD="mona lisa \(U D\)"
GL2_GAZE_TL_TR="mona lisa \(TL TR\)"
GL2_GAZE_BL_BR="mona lisa \(BL BR\)"
GL2_MORPH="morph targets"
GL2_PHYSICS="metallic-roughness|physics"
GL2_SVG="SVG|look_at"
GL2_STYLISED="stylised|pointer hover"
# Not run in CI: the film() short on WebGL2 (it timed out taking screenshots
# under SwiftShader; the same test still runs on WebGPU in
# playground-webgpu-film). `check` counts it as deliberately skipped.
GL2_SKIP="film\(\) short"

# Prefix listed tests with the app so the two apps' titles stay distinct.
pg() { npm exec -w @motion-sdk/playground -- playwright test "$@" </dev/null | sed -E 's/^(\s+\[)/\1playground:/'; return "${PIPESTATUS[0]}"; }
city() { npm exec -w @motion-sdk/city-game -- playwright test "$@" </dev/null | sed -E 's/^(\s+\[)/\1city:/'; return "${PIPESTATUS[0]}"; }

shard() {
  local name="$1"; shift
  case "$name" in
    playground-webgpu-renders) pg --project=webgpu --grep "$GPU_RENDERS" "$@" ;;
    playground-webgpu-film) pg --project=webgpu --grep "$GPU_FILM" "$@" ;;
    playground-webgpu-xr-morph) pg --project=webgpu --grep "$GPU_XR_MORPH" "$@" ;;
    playground-webgpu-assets) pg --project=webgpu --grep "$GPU_ASSETS" "$@" ;;
    playground-webgpu-svg) pg --project=webgpu --grep "$GPU_SVG" "$@" ;;
    playground-webgpu-rest) pg --project=webgpu --project=device-lost --grep-invert "$GPU_RENDERS|$GPU_FILM|$GPU_XR_MORPH|$GPU_ASSETS|$GPU_SVG" "$@" ;;
    playground-webgl2-renders) pg --project=webgl2 --grep "$GL2_RENDERS" "$@" ;;
    playground-webgl2-patches) pg --project=webgl2 --grep "$GL2_PATCHES" "$@" ;;
    playground-webgl2-gaze-lr) pg --project=webgl2 --grep "$GL2_GAZE_LR" "$@" ;;
    playground-webgl2-gaze-ud) pg --project=webgl2 --grep "$GL2_GAZE_UD" "$@" ;;
    playground-webgl2-gaze-tl-tr) pg --project=webgl2 --grep "$GL2_GAZE_TL_TR" "$@" ;;
    playground-webgl2-gaze-bl-br) pg --project=webgl2 --grep "$GL2_GAZE_BL_BR" "$@" ;;
    playground-webgl2-morph) pg --project=webgl2 --grep "$GL2_MORPH" "$@" ;;
    playground-webgl2-physics) pg --project=webgl2 --grep "$GL2_PHYSICS" "$@" ;;
    playground-webgl2-svg) pg --project=webgl2 --grep "$GL2_SVG" "$@" ;;
    playground-webgl2-stylised) pg --project=webgl2 --grep "$GL2_STYLISED" "$@" ;;
    playground-webgl2-rest) pg --project=webgl2 --grep-invert "$GL2_RENDERS|$GL2_PATCHES|$GL2_GAZE|$GL2_SKIP|$GL2_MORPH|$GL2_PHYSICS|$GL2_SVG|$GL2_STYLISED" "$@" ;;
    city-drive) city --project=webgpu --grep "car can be entered" "$@" ;;
    city-webgl2) city --project=webgl2 "$@" ;;
    city-phone) city --project=webgpu --grep "phone booth" "$@" ;;
    city-webgpu) city --project=webgpu --grep-invert "car can be entered|phone booth" "$@" ;;
    *) echo "unknown shard $name (try: scripts/e2e-shards.sh list)" >&2; return 2 ;;
  esac
}

tests() { grep -E '^\s+\[' | sed -E 's/^\s+//' | sort; }

case "${1:-}" in
  list) printf '%s\n' "${SHARDS[@]}" ;;
  check)
    want="$({ pg --list; city --list; } | tests)"
    got="$({ for s in "${SHARDS[@]}"; do shard "$s" --list; done; pg --project=webgl2 --grep "$GL2_SKIP" --list; } | tests)"
    if [[ -z "$want" || "$want" != "$got" ]]; then
      echo "::error::e2e shards do not cover every Playwright test exactly once (edit scripts/e2e-shards.sh)" >&2
      diff <(echo "$want") <(echo "$got") >&2 || true
      exit 1
    fi
    echo "e2e shards cover all $(wc -l <<<"$want") Playwright tests exactly once (skipped on purpose: $(pg --project=webgl2 --grep "$GL2_SKIP" --list | tests | tr '\n' ' '))"
    ;;
  all) for s in "${SHARDS[@]}"; do shard "$s"; done ;;
  "") echo "usage: scripts/e2e-shards.sh list | check | all | <shard>" >&2; exit 2 ;;
  *) shard "$@" ;;
esac

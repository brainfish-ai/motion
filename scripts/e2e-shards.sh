#!/usr/bin/env bash
# Playwright smoke tests split into shards that CI runs on parallel runners.
# SwiftShader renders a frame every second or two, so one runner took ~15 min
# for everything; each shard here takes about 2-4 min (balanced by measured time).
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

SHARDS=(playground-webgpu-renders playground-webgpu-rest playground-webgl2-renders playground-webgl2-patches playground-webgl2-rest city-drive city-webgl2 city-webgpu)

# Prefix listed tests with the app so the two apps' titles stay distinct.
pg() { npm exec -w @motion-sdk/playground -- playwright test "$@" </dev/null | sed -E 's/^(\s+\[)/\1playground:/'; return "${PIPESTATUS[0]}"; }
city() { npm exec -w @motion-sdk/city-game -- playwright test "$@" </dev/null | sed -E 's/^(\s+\[)/\1city:/'; return "${PIPESTATUS[0]}"; }

shard() {
  local name="$1"; shift
  case "$name" in
    playground-webgpu-renders) pg --project=webgpu --grep "playground renders" "$@" ;;
    playground-webgpu-rest) pg --project=webgpu --project=device-lost --grep-invert "playground renders" "$@" ;;
    playground-webgl2-renders) pg --project=webgl2 --grep "playground renders" "$@" ;;
    playground-webgl2-patches) pg --project=webgl2 --grep "patches|texture" "$@" ;;
    playground-webgl2-rest) pg --project=webgl2 --grep-invert "playground renders|patches|texture" "$@" ;;
    city-drive) city --project=webgpu --grep "car can be entered" "$@" ;;
    city-webgl2) city --project=webgl2 "$@" ;;
    city-webgpu) city --project=webgpu --grep-invert "car can be entered" "$@" ;;
    *) echo "unknown shard $name (try: scripts/e2e-shards.sh list)" >&2; return 2 ;;
  esac
}

tests() { grep -E '^\s+\[' | sed -E 's/^\s+//' | sort; }

case "${1:-}" in
  list) printf '%s\n' "${SHARDS[@]}" ;;
  check)
    want="$({ pg --list; city --list; } | tests)"
    got="$(for s in "${SHARDS[@]}"; do shard "$s" --list; done | tests)"
    if [[ -z "$want" || "$want" != "$got" ]]; then
      echo "::error::e2e shards do not cover every Playwright test exactly once (edit scripts/e2e-shards.sh)" >&2
      diff <(echo "$want") <(echo "$got") >&2 || true
      exit 1
    fi
    echo "e2e shards cover all $(wc -l <<<"$want") Playwright tests exactly once"
    ;;
  all) for s in "${SHARDS[@]}"; do shard "$s"; done ;;
  "") echo "usage: scripts/e2e-shards.sh list | check | all | <shard>" >&2; exit 2 ;;
  *) shard "$@" ;;
esac

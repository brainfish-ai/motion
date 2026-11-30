#!/usr/bin/env bash
# Native gameplay capture: scripted route -> replay scene -> motion-sdk MP4 -> HUD burned in.
#   tools/capture.sh m3 20 out/        (needs motion-sdk on PATH or MOTION_SDK=path/to/motion-sdk)
set -euo pipefail
route="${1:-m1}"
seconds="${2:-18}"
out="${3:-capture}"
here="$(cd "$(dirname "$0")/.." && pwd)"
sdk="${MOTION_SDK:-motion-sdk}"
mkdir -p "$out"
(cd "$here" && npm run --silent replay -- "$route" "$seconds" "$out/$route.json")
"$sdk" render "$out/$route.json" --export capture --width 1280 --height 720 --encoder ffmpeg -o "$out/$route-raw.mp4"
fonts="$here/../../crates/motion-sdk-render/assets/fonts"
ffmpeg -y -loglevel error -i "$out/$route-raw.mp4" -vf "ass=$out/$route.ass:fontsdir=$fonts" -c:v libx264 -crf 19 -pix_fmt yuv420p -movflags +faststart "$out/$route.mp4"
ffmpeg -y -loglevel error -ss "$(awk "BEGIN{print $seconds*0.55}")" -i "$out/$route.mp4" -frames:v 1 "$out/$route.png"
echo "wrote $out/$route.mp4 and $out/$route.png"

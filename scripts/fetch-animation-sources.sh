#!/usr/bin/env bash
# Download the CC0 source files of the bundled humanoid animation library and
# the example characters, check their hashes and rebuild the committed assets:
#
#   scripts/fetch-animation-sources.sh [work-dir]
#
# Universal Animation Library 1 and 2 (free editions) by Quaternius and Mini
# Characters by Kenney, all CC0 1.0. The originals are ~45 MB, so they are
# not committed; the builds are small enough to keep in the repo.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="${1:-$root/target/animation-sources}"
mkdir -p "$work"
cd "$work"

ua="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"

# itch.io hands out a short-lived download link per file.
itch() {
  local page="$1" file="$2" out="$3"
  [ -f "$out" ] && return
  local url
  url=$(curl -fsSL -A "$ua" -X POST "https://quaternius.itch.io/$page/file/$file?source=game_download&as_props=1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).url))')
  curl -fsSL -A "$ua" -o "$out" "$url"
}

kenney() {
  local page="$1" out="$2"
  [ -f "$out" ] && return
  local id url
  curl -fsSL -A "$ua" -c cookies -b cookies -o /dev/null "https://kenney.nl/assets/$page"
  id=$(printf 'assets/%s' "$page" | od -An -tx1 | tr -d ' \n')
  url=$(curl -fsSL -A "$ua" -c cookies -b cookies -H "Referer: https://kenney.nl/assets/$page" "https://kenney.nl/download-link/$id" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).url))')
  curl -fsSL -A "$ua" -b cookies -o "$out" "$url"
}

itch universal-animation-library 17958403 ual1.zip
itch universal-animation-library-2 17958478 ual2.zip
kenney mini-characters mini-characters.zip

sha256sum -c - <<'EOF'
cc73fc4e495b82958207316596317a3f40b9fa38065bde1027937452da537724  ual1.zip
4008ea208a604773a2b2177d965f0f5d3195498b5bf838c3f5785d68e95f2a68  ual2.zip
add348e98ab9e23d9973c4740ef2c5cceb229c742106aca2d56b30a8f1241bb7  mini-characters.zip
EOF

unzip -o -j -q ual1.zip 'Universal Animation Library\[Standard\]/Unreal-Godot/UAL1_Standard*.glb'
unzip -o -j -q ual2.zip 'Universal Animation Library 2\[Standard\]/Unreal-Godot/UAL2_Standard_RM.glb' \
  'Universal Animation Library 2\[Standard\]/Female Mannequin/Unreal-Godot/Mannequin_F.glb'
unzip -o -j -q mini-characters.zip 'Models/GLB format/character-female-b.glb' 'Models/GLB format/Textures/colormap.png'

build="node $root/scripts/build-animation-library.mjs"
chars="$root/examples/assets/characters"
$build library UAL1_Standard_RM.glb UAL2_Standard_RM.glb "$root/crates/motion-sdk-render/assets/animations/humanoid-library.glb"
$build strip UAL1_Standard.glb "$chars/mannequin.glb"
$build strip Mannequin_F.glb "$chars/mannequin-f.glb"
$build strip character-female-b.glb "$chars/kenney-mini.glb"
cp colormap.png "$chars/Textures/colormap.png"

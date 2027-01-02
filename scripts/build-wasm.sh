#!/usr/bin/env bash
# Build the browser bundles into packages/core/wasm/{webgpu,webgpu-authoring,webgl,webgpu-xr,webgl-xr,webgpu-splat,webgl-splat,webgpu-physics,webgl-physics,webgpu-outdoor,webgl-outdoor,webgpu-motion-blur,webgl-motion-blur,...}:
# cargo (wasm32, profile wasm-release) -> wasm-bindgen (--target web) -> wasm-opt.
#
# Pinned tools are downloaded into $MOTION_TOOLS (default target/web-tools)
# unless matching versions are already on PATH.
#
#   scripts/build-wasm.sh            # all bundles (webgpu player, webgpu-authoring, webgl, and the
#                                    # opt-in WebXR pair webgpu-xr / webgl-xr for @motion-sdk/core/xr, and the
#                                    # opt-in Gaussian splat pair webgpu-splat / webgl-splat, and the
#                                    # opt-in physics pair webgpu-physics / webgl-physics, and the
#                                    # opt-in outdoor pair webgpu-outdoor / webgl-outdoor, and the
#                                    # opt-in motion-blur pair webgpu-motion-blur / webgl-motion-blur, and the
#                                    # opt-in CPU path tracer path-trace for @motion-sdk/core/path-trace, and
#                                    # the opt-in live physics bundle live for @motion-sdk/core/physics)
#   scripts/build-wasm.sh webgpu     # one bundle
#   PROFILE=dev scripts/build-wasm.sh webgpu   # fast debug build, no wasm-opt
set -euo pipefail

WASM_BINDGEN_VERSION=0.2.130   # must equal the wasm-bindgen crate (Cargo.lock)
BINARYEN_VERSION=133

root="$(cd "$(dirname "$0")/.." && pwd)"
target_dir="${CARGO_TARGET_DIR:-$root/target}"
tools="${MOTION_TOOLS:-$target_dir/web-tools}"
profile="${PROFILE:-wasm-release}"
out="$root/packages/core/wasm"
bundles=("${@:-webgpu webgpu-authoring webgl webgpu-xr webgl-xr webgpu-splat webgl-splat webgpu-physics webgl-physics webgpu-outdoor webgl-outdoor webgpu-motion-blur webgl-motion-blur webgpu-print webgl-print webgpu-fur webgl-fur webgpu-controlnet webgl-controlnet path-trace live}")
read -r -a bundles <<<"${bundles[*]}"

mkdir -p "$tools"
os="$(uname -s)"
arch="$(uname -m)"

wasm_bindgen="$(command -v wasm-bindgen || true)"
if [[ -z "$wasm_bindgen" || "$("$wasm_bindgen" --version)" != "wasm-bindgen $WASM_BINDGEN_VERSION" ]]; then
  case "$os-$arch" in
    Linux-x86_64) triple=x86_64-unknown-linux-musl ;;
    Linux-aarch64) triple=aarch64-unknown-linux-gnu ;;
    Darwin-arm64) triple=aarch64-apple-darwin ;;
    Darwin-x86_64) triple=x86_64-apple-darwin ;;
    *) echo "install wasm-bindgen-cli $WASM_BINDGEN_VERSION (cargo install wasm-bindgen-cli --version $WASM_BINDGEN_VERSION)" >&2; exit 1 ;;
  esac
  dir="$tools/wasm-bindgen-$WASM_BINDGEN_VERSION-$triple"
  if [[ ! -x "$dir/wasm-bindgen" ]]; then
    echo "fetching wasm-bindgen $WASM_BINDGEN_VERSION" >&2
    curl -fsSL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$WASM_BINDGEN_VERSION/wasm-bindgen-$WASM_BINDGEN_VERSION-$triple.tar.gz" | tar xz -C "$tools"
  fi
  wasm_bindgen="$dir/wasm-bindgen"
fi

wasm_opt="$(command -v wasm-opt || true)"
if [[ "$profile" != "dev" && ( -z "$wasm_opt" || "$("$wasm_opt" --version)" != *"version $BINARYEN_VERSION"* ) ]]; then
  case "$os-$arch" in
    Linux-x86_64) plat=x86_64-linux ;;
    Linux-aarch64) plat=aarch64-linux ;;
    Darwin-arm64) plat=arm64-macos ;;
    Darwin-x86_64) plat=x86_64-macos ;;
    *) echo "install binaryen $BINARYEN_VERSION (wasm-opt)" >&2; exit 1 ;;
  esac
  dir="$tools/binaryen-version_$BINARYEN_VERSION"
  if [[ ! -x "$dir/bin/wasm-opt" ]]; then
    echo "fetching binaryen $BINARYEN_VERSION" >&2
    curl -fsSL "https://github.com/WebAssembly/binaryen/releases/download/version_$BINARYEN_VERSION/binaryen-version_$BINARYEN_VERSION-$plat.tar.gz" | tar xz -C "$tools"
  fi
  wasm_opt="$dir/bin/wasm-opt"
fi

for bundle in "${bundles[@]}"; do
  crate=motion-sdk-wasm
  case "$bundle" in
    webgpu) features=webgpu ;;
    # Authoring and the WebGL2 fallback include SVG drawings, shader graphs and
    # the stylise pass. HTML, physics and motion blur are opt-in features and
    # are left out so these bundles stay under size-limit.json (authoring
    # 475 kB, WebGL2 950 kB). Every WebGL2 bundle carries `ao` (`post.ao`
    # screen-space occlusion and contact shadows), since the loader may pick
    # any of them for a scene that uses it.
    webgpu-authoring) features=webgpu,authoring,svg,stylise,shader-graph ;;
    webgl) features=webgl,authoring,svg,stylise,shader-graph,ao ;;
    # WebXR (opt-in, loaded only by @motion-sdk/core/xr): the lean WebGPU
    # player and the WebGL2 build, each plus per-eye views. Same feature
    # sets as the non-XR bundles so the XR pair stays under the same caps.
    webgpu-xr) features=webgpu,xr ;;
    webgl-xr) features=webgl,authoring,svg,stylise,xr,shader-graph,ao ;;
    # Gaussian splats (opt-in, picked by the loader for scenes with `splats`):
    # webgpu bundle with splats but no shader graphs; authoring WebGL2 fallback
    # with shader graphs. Separate bundles so the default ones stay under their caps.
    webgpu-splat) features=webgpu,authoring,svg,stylise,splat ;;
    webgl-splat) features=webgl,authoring,svg,stylise,splat,shader-graph,ao ;;
    # Physics (opt-in, picked by the loader for scenes with rigid bodies,
    # shatter, cloth, flood water or joints): the authoring and WebGL2
    # feature sets plus the physics simulation and live `post.motion_blur`
    # (same opt-in download; keeps lean/XR under their caps). Separate so the
    # default ones stay physics/motion-blur-free.
    webgpu-physics) features=webgpu,authoring,svg,stylise,physics,shader-graph,motion-blur ;;
    webgl-physics) features=webgl,authoring,svg,stylise,physics,shader-graph,motion-blur,ao ;;
    # Outdoor worlds (opt-in, picked by the loader for blades, wind, height
    # fog, valleys/bowls, hemisphere lights): authoring plus outdoor shading
    # (grass transmission/rim, spectral haze, dual-lobe water glitter).
    webgpu-outdoor) features=webgpu,authoring,svg,stylise,outdoor,shader-graph ;;
    webgl-outdoor) features=webgl,authoring,svg,stylise,outdoor,shader-graph,ao ;;
    # Real-time motion blur alone (size / clippy matrix; the loader uses the
    # physics pair, which also enables this feature).
    webgpu-motion-blur) features=webgpu,authoring,svg,stylise,shader-graph,motion-blur ;;
    webgl-motion-blur) features=webgl,authoring,svg,stylise,shader-graph,motion-blur,ao ;;
    # Visual language / print (opt-in, picked by the loader for G-buffer ink,
    # cel upgrades, halftone/riso, 1-bit/Bayer dither, pixel-art depth contours,
    # tilt-shift DOF, hidden-line wireframes, wet streets, hold_fps, post passes).
    webgpu-print) features=webgpu,svg,print ;;
    webgl-print) features=webgl,svg,print ;;
    # Character fur / meshopt / real-topology wireframe (opt-in, loaded only by
    # @motion-sdk/core/fur): authoring + meshopt + shell/fin fur + quad wireframe
    # (+ GPU compute skinning on WebGPU). Default bundles add 0 bytes.
    webgpu-fur) features=webgpu,authoring,svg,stylise,fur,gpu-skin ;;
    webgl-fur) features=webgl,authoring,svg,stylise,fur,ao ;;
    # ControlNet 4-pass previz + BVH mocap retargeting (opt-in, loaded only by
    # @motion-sdk/core/controlnet): synchronized clay/depth/normal/OpenPose
    # (4x MSAA nearest-depth resolve on WebGPU; single-sample MRT on WebGL2) +
    # runtime `.bvh` retargeting. Default bundles add 0 bytes.
    webgpu-controlnet) features=webgpu,authoring,svg,stylise,controlnet ;;
    webgl-controlnet) features=webgl,authoring,svg,stylise,controlnet,ao ;;
    # CPU path tracer (opt-in, loaded only by @motion-sdk/core/path-trace):
    # its own crate with no GPU code, so it runs in Node and browsers and no
    # other bundle grows. Compiled for speed (opt-level 3, wasm-opt -O3):
    # tracing time matters more than download size here. The spec crate only
    # parses and validates the scene, once per render, so it stays at `z` like
    # in every other bundle (89 kB brotli less, same tracing time).
    path-trace) crate=motion-sdk-path-trace-wasm ;;
    # Live per-frame physics (opt-in, loaded only by @motion-sdk/core/physics):
    # its own small crate, so no rendering bundle grows.
    live) crate=motion-sdk-live-wasm ;;
    *) echo "unknown bundle $bundle (webgpu | webgpu-authoring | webgl | webgpu-xr | webgl-xr | webgpu-splat | webgl-splat | webgpu-physics | webgl-physics | webgpu-outdoor | webgl-outdoor | webgpu-motion-blur | webgl-motion-blur | webgpu-print | webgl-print | webgpu-fur | webgl-fur | webgpu-controlnet | webgl-controlnet | path-trace | live)" >&2; exit 1 ;;
  esac
  echo "building $bundle ($profile)" >&2
  if [[ "$crate" == motion-sdk-live-wasm ]]; then
    cargo build -p "$crate" --lib --target wasm32-unknown-unknown --profile "$profile" --locked
  elif [[ "$crate" == motion-sdk-wasm ]]; then
    cargo build -p motion-sdk-wasm --lib --target wasm32-unknown-unknown \
      --profile "$profile" --no-default-features --features "$features" --locked
  else
    CARGO_PROFILE_WASM_RELEASE_OPT_LEVEL=3 cargo build -p "$crate" --lib --target wasm32-unknown-unknown \
      --profile "$profile" --locked \
      --config 'profile.wasm-release.package.motion-sdk-spec.opt-level="z"'
  fi
  dir_name="$profile"
  [[ "$profile" == "dev" ]] && dir_name=debug
  rm -rf "$out/$bundle"
  "$wasm_bindgen" --target web --out-dir "$out/$bundle" --out-name motion_sdk \
    "$target_dir/wasm32-unknown-unknown/$dir_name/${crate//-/_}.wasm"
  if [[ "$profile" != "dev" ]]; then
    # wasm-opt inlines every function with a single caller by default, which
    # welds big functions together and compresses badly: capping it at small
    # functions (-ocimfs) trims tens of KB brotli. Memory is our own (not
    # imported), so it starts zeroed and Rust leaves the low 1 KB unused.
    # Functions are laid out by name, so the monomorphizations of one generic
    # and the functions of one module sit together and compress far better
    # (about 7 KB brotli on the authoring bundle).
    # -Oz repeated to a fixed point suits the player and the authoring
    # bundle; -Os repeated to a fixed point suits the larger WebGL2 bundle.
    level=(-Os --converge)
    if [[ "$bundle" == live || "$bundle" == webgpu || "$bundle" == webgpu-authoring || "$bundle" == webgpu-xr || "$bundle" == webgpu-splat || "$bundle" == webgpu-physics || "$bundle" == webgpu-outdoor || "$bundle" == webgpu-motion-blur || "$bundle" == webgpu-print || "$bundle" == webgpu-fur ]]; then
      level=(-Oz --converge)
    fi
    if [[ "$bundle" == path-trace ]]; then
      level=(-O3)
    fi
    "$wasm_opt" "${level[@]}" -ocimfs 20 --reorder-functions-by-name --low-memory-unused --zero-filled-memory --strip-debug --strip-producers \
      --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
      --enable-mutable-globals --enable-reference-types --enable-multivalue \
      -o "$out/$bundle/motion_sdk_bg.wasm" "$out/$bundle/motion_sdk_bg.wasm"
    # Short wasm-bindgen import/export names: smaller glue JS and wasm.
    node "$root/scripts/shorten-wasm-names.mjs" "$out/$bundle"
  fi
  ls -l "$out/$bundle" >&2
done

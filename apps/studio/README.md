# Motion Studio

A local-first desktop game and 3D studio built on the Motion SDK. You describe a change, it
becomes a typed, undoable edit to the scene and its TypeScript. Four modes work on the same
project: Play runs a game live in the viewport, Edit changes the scene by hand, Code shows its
scripts and Film frames and exports it (for games, a trailer).

## Run it

Motion Studio lives at `apps/studio` in the [Motion SDK](https://github.com/brainfish-ai/motion)
monorepo. Needs Node 20.19 or newer and a stable Rust toolchain (1.89 or newer).

From the repository root:

```sh
npm ci
npm run build:wasm             # once, so @motion-sdk/core has its WebGL bundle
npm run dev -w @motion-sdk/studio          # browser preview at http://127.0.0.1:1420
npm run tauri -w @motion-sdk/studio -- dev # desktop app with the Rust core
npm run tauri -w @motion-sdk/studio -- build
```

Or from this directory after `npm ci` at the repo root:

```sh
npm run dev
npm run tauri -- dev
npm run tauri -- build   # installers under apps/studio/target/release/bundle
```

The Rust crates are a nested Cargo workspace here (not members of the root
`crates/*` workspace), so run `cargo` commands from `apps/studio`.

Linux also needs the WebKitGTK and GTK development packages:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev libssl-dev libdbus-1-dev build-essential pkg-config
```

API keys on Linux need a Secret Service provider, such as GNOME Keyring or KWallet.
Provider keys are never committed: the desktop app stores them in the OS keychain
(and the browser preview never accepts a key). Defaults talk to public provider
endpoints such as `api.anthropic.com` only when you supply a key at runtime.

## Check it

From this directory (or via `npm run … -w @motion-sdk/studio` from the repo root):

```sh
npm run build                  # type check and bundle
npm test                       # unit tests
npm run e2e                    # interaction tests in Chrome (set CHROME_PATH if needed)
npm run screenshots            # 2880x1800 captures into artifacts/qa
npm run licenses               # dependency license check
npm run icons                  # rebuild desktop icons from src-tauri/app-icon.svg
cargo fmt --all --check
cargo test --workspace
cargo test -p studio-agent --test keychain -- --ignored   # uses the real OS keychain
```

Desktop release builds and updater signing are documented in
[`docs/RELEASING.md`](docs/RELEASING.md). The workflow is
[`.github/workflows/release-studio.yml`](../../.github/workflows/release-studio.yml)
at the monorepo root.

## What is real and what is sample

| Area | State |
| --- | --- |
| Typed commands, undo, branches, turn revert, TypeScript sync | Real, in Rust and mirrored in TypeScript |
| Project folders (`project.motion.json` plus `scene/`) | Real in the desktop app |
| API keys in the OS keychain | Real in the desktop app; the browser preview never accepts a key |
| Model providers (OpenAI-compatible, Anthropic, Gemini), routing, budgets, retry | Implemented and tested against fake servers; **not yet run against a live provider** |
| Image assets (textures, material maps, skies, decals, reference sheets) | Implemented and tested against fake servers; **not yet run against a live gateway**. Desktop app only. Bound to materials and the sky in 3D scenes |
| MCP over stdio and `127.0.0.1:7420` | Real |
| Viewport | Scenes with real geometry, including every new Empty Studio project, render live in 3D with `@motion-sdk/core` (WebGL 2). The four older samples are **pre-rendered images** with live adjustments |
| Four-view sheet | A reference image that is not re-rendered after edits. The checklist beside it is computed from the scene data |
| Frame and video export | PNG frames and WebM video; H.264 MP4 in the desktop app when `ffmpeg` is installed |
| Film (path-traced) export | Real in the desktop app, on the GPU or the CPU; needs no model or key |
| Play mode and play-test | Real, in the browser preview; **not yet tried in the desktop app** |
| Publish: size budget, checks, web and portal ZIPs | Real; saving files from the desktop app is **not yet tried** |
| Publish to a share link | A placeholder address only; nothing is hosted or uploaded |
| GLB and USD export | Not implemented. TypeScript bundle export works |

When no model can be used, prompts are handled by a small set of built-in rules, and the reply
says why. They understand edits such as "brass roughness 0.4", "knurl pitch 1.2 mm",
"move the softbox left" and "AO 0.6".

## Games

The New game screen starts from a description or one of four games: Street Tennis, Tower Siege,
Kart Arena and Domino Puzzler. A project whose main script calls `defineGame` from
`@motion-sdk/game` is a game. It opens in Play, where it runs live in the viewport: the engine draws the project's scene and the game's
scripts and physics run in a web worker with network access removed. Take the controls, let the
built-in agent play, or share them. Play-test runs the game headlessly at three skill levels,
reports win rates and what it found with before and after frames, and proposes one change to
`config.ts` it measured as better. It applies only when you press Keep changes, and Revert puts
it back.

In Edit, entities carry components (rigid body, collider, controller, script) that the game reads,
and the outline groups them by level. Film cuts a trailer shot list from play-test moments and
renders it with the CPU path tracer (the desktop app uses the GPU). Publish checks secrets,
licences, download size, an estimated phone frame rate and whether the game can be won, then
exports a static web build or a portal ZIP.

The games are seeds in `crates/studio-db/seeds/`. Edit the scripts in Code and Play restarts
with them; `node scripts/generate-seed.mjs <id>` rebuilds a seed's scene after its scripts
change.

```sh
scripts/build-wasm.sh webgpu webgl live path-trace   # from the repository root
node scripts/build-game.mjs                # a static web page of the game in dist-game/
```

The build reports what a WebGPU browser downloads (`dist-game/size.json`); without WebGPU the
page also fetches the WebGL 2 renderer, which takes it well past 500 KB.

## Building a 3D scene

Start an **Empty Studio** project. It has a cyclorama stage, a key and a rim light and a camera,
and no picture behind it.

- **Outliner +** adds products (lathed bottle, can, glass, ice cube), primitives, lights and
  cameras.
  Delete with the Delete key or the inspector.
- **Inspector** edits geometry (a box can be bevelled, or made an uneven faceted block), material
  values (clearcoat, transmission, IOR, opacity, how strong the normal map is) and
  texture slots (albedo, normal, roughness, metallic, decal) from the project's `assets/` folder,
  light kind and target, camera target and focal length, and the sky and backdrop.
- **Viewport**: drag to orbit, right- or Shift-drag to pan, wheel to zoom, double-click to return
  to the camera. Click an object to select it and drag its handle with the Move, Rotate or Scale
  tool. The faint frame is the 16:9 area that exports.
- **Dopesheet**: select an object, move the playhead and press **+ Key**. Editing an animated
  value keys it at the playhead. Keys have easing and can be deleted; FPS, length and looping
  are set in the same bar.
- **Export**: a PNG of the current frame, or a video of the timeline at 720p or 1080p.

The bot does the same with typed commands: it can generate maps, build and light the scene, key
the camera and objects, and check rendered frames.

### Recording from the command line

```sh
node scripts/author-ad-scene.mjs artifacts/ad-project   # draws textures, builds the scene over MCP
node scripts/record-scene.mjs artifacts/ad-project --out artifacts/record
```

`record-scene.mjs` loads any project folder, renders every frame with the app's own renderer in
headless Chromium and encodes H.264 with `ffmpeg`. On Linux it uses native GL (Mesa's llvmpipe
without a GPU), which is many times faster than Chrome's software renderer.

## Long sessions

The settings below are in the `harness` section of
`crates/studio-agent/defaults/routing.json`, and your saved routing can override them.

- **Memory**: the latest `history_turns` turns are sent in full. Older ones are folded into a
  ledger built from the stored turns, without a model call, which keeps your constraints and the
  current objective. The thread itself is never trimmed.
- **Large scenes**: above `compaction_ratio` of the model's context window, the scene is sent as
  an outline and the model reads details with a read-only `inspect_scene` tool.
- **Failures**: rate limits, server errors, dropped connections and empty replies are retried on
  the same model with backoff before the fallback chain. A step cut off at the output limit is
  retried once with the role's `max_tokens_on_length`.
- **Loops**: a model repeating itself without changing the scene is warned, then stopped.
- **Stop and steer**: while a turn runs, **Stop** ends it and keeps the finished edits, and
  anything you send is read at the next step.
- **Project notes**: the bot saves lasting preferences to `.motion/notes.md` in the project and
  reads them in later sessions. Keys and tokens are removed before saving.

## Models and providers

Each role has its own provider, model and fallbacks. **Active provider** in Models & Providers
(`active_provider` in the routing) instead routes every role through one provider: a role then
uses that provider's `role_models` entry, whose first model is primary and whose others are its
only fallbacks. A provider without an entry for a chat role serves it with its first listed
model; an empty list leaves the role unassigned there. Anthropic, Google, OpenAI and xAI map no
image model, so image requests need another active provider. A preset returns to per-role routing.

While a turn runs, the chat shows the reply, the tool steps and the model's reasoning as they
arrive. Anthropic and Gemini only send readable reasoning when asked, which their
`show_thinking` setting does whenever an effort is sent; OpenAI-compatible endpoints stream
`reasoning_content`, `reasoning` or `reasoning_details` where they offer it. OpenAI does not.

The bot can look at its own work with `render_preview`: a still at any frame, or a contact sheet
of several frames, from the scene camera or a hero, front, side, top or detail view, limited by
`render_preview` in the routing (1600 px longest edge and 400 KB by default, three a turn). `tool_result_images` says whether
a provider takes the picture inside the tool result (`inline`), in the next user message
(`follow_up`, the default) or not at all. A model listed in `models_without_vision` gets the
vision reviewer's words instead.

After its edits, the vision reviewer checks the render and lists findings as P0, P1 or P2. A
still scene is checked on one frame; an animated one on a contact sheet that shows both ends and
both sides of as many cuts as fit. The review is skipped when the editing model has already looked
at the final edit (for an animated scene, on a sheet with at least `inspect_min_frames` distinct
frames spanning `inspect_min_spread` of it). It is also skipped, and the turn says "Not reviewed"
with the reason, when no vision reviewer is connected, the render fails, the review does not fit
the budget, the reviewer does not answer, or the model's `verify_retry` is off. Fixes made after a
review are not reviewed again, and the turn says so.

## Skills

Skills are short instructions the bot reads when a task calls for them. The bundled ones are in
[`skills/`](skills): art direction, motion, typography, seams, launch structure, assets, audio
and visual review. `anti-slop-doctrine` is always in the prompt; the others are listed by name
and read with the `load_skill` tool.

A project can add its own in `.motion/skills/<name>/SKILL.md`, with optional `references/` and
`assets/` Markdown files. A skill with a bundled name replaces the bundled one. Project text is
treated as untrusted: key-shaped strings are redacted, it is fenced and labelled `project` for the
model, it cannot take room in the index from bundled skills, and the turn names the ones it used. The frontmatter
needs `name` (the folder name), `description`, `category` and `priority` (`core`, `p0` or `p1`),
and may set `requires` and `always_on`. Links are not followed. The caps are in the `skills`
section of `crates/studio-agent/defaults/routing.json`.

## Image assets

Ask for an image ("generate a walnut albedo texture") and the desktop app sends it to the
**Asset Generation** role. Its provider, model and fallback chain come from
`crates/studio-agent/defaults/routing.json` plus your saved settings, and can be changed under
Models & Providers. Keys for the gateways are added there too.

- Results are written to the project's `assets/` folder, and the turn shows the path, the provider
  and model that served it, and the cost the provider reported.
- An identical request is served from a content-addressed cache under `.motion/cache/assets`
  without a second call. Sample projects keep both in the app's data folders.
- With no key stored, the turn says so and offers to open the settings. Nothing is generated.
- One Vercel AI Gateway or OpenRouter key is enough for both planning and images: the planner,
  fast coder and vision roles fall back to those gateways when no other key is stored.
- The browser preview never generates images, and the MCP server does not offer the tool.

## Scripts and export

Modifiers added or changed in Studio are written to the main script under `modifiers`, and editing
that entry changes the stack. Export writes one `.scene-bundle.ts` module: package imports at the
top, the project's scripts in dependency order, one default export, and a `sceneState` constant
with the transforms and materials at the time of export. Running it needs `@motion-sdk` packages
that provide the names the sample scripts import, which the published 0.8.0 packages mostly do not.

## Limits of the 3D viewport

The viewport and Fast export use `@motion-sdk/core` on WebGL 2. They rasterise; they do not trace
rays. [Film export](#film-export) does.

| Mode | What runs |
| --- | --- |
| Solid | One grey clay material, rasterised |
| Lit | Scene materials and lights with one shadow map |
| Final (raster) | Lit, plus bloom, colour grade, ambient occlusion, contact shadows and, at f/5.6 or wider, depth of field |

MSAA is 4× in final quality and 1× in preview quality. Exports are always final quality. The
viewport uses preview quality on a software GPU, which skips every Final effect. Saved projects
call Final `path_trace`, and keep `path_tracer`, `spp`, `max_spp` and `bounces`; the renderer
reads none of those four, and the interface no longer offers them.

- One light casts shadows: the key (`softbox_key`), or else the first that can.
- Glass and ice (anything with transmission or opacity below 1) are left out of the engine's
  shadow map and ambient occlusion. A soft disc under each one that rests on something stands in
  while Contact AO is on.
- Transmission is a see-through control, not physical refraction. What is behind shows through by
  blending, undistorted. The bent ray only looks up the built-in studio, not the scene, and there
  is no thickness or absorption. What transmission leaves of the surface (1 minus the value) is
  lit as solid colour, which reads as milkiness on white ice. Roughness barely changes how much
  shows through; Transmission and Opacity do. Both faces of a see-through body are drawn, so it
  veils twice.
- Textures above 1024 px keep their detail, up to 4096. They cost GPU memory.
- The sky image is drawn as a dome and tints the fill light. Reflections use the built-in studio.
- Modifiers (bevel, knurl and the rest) apply to the sample parts only, not to 3D geometry.
- Export takes seconds per frame without a GPU.

## Film export

The Export dialog's **Render mode** switches between Fast (WebGL) and Film (Path-Traced). Film
path traces each frame with the Motion SDK's `motion-sdk-render` crate, for PNG stills and for
video, with progress per sample and Cancel.

- **Quality**: Preview (32 samples, 4 bounces), Production (128, 8), Film (512, 12), or your own.
- **Denoiser**: Auto runs Intel Open Image Denoise when `oidnDenoise` is installed and the
  built-in A-Trous filter otherwise. It can also be A-Trous only, or off.
- **Device**: Auto uses a hardware GPU (Metal, Vulkan or DX12) and otherwise every CPU core. A
  software adapter counts as no GPU. If the GPU cannot take a scene, Auto falls back to the CPU.
- **Camera and atmosphere**: aperture, focus distance, exposure (an offset from the document's),
  tone mapping and fog.

Limits:

- Film needs the desktop app. The browser preview shows the controls and keeps Fast.
- Text, image textures and the sky image are not drawn, and decal sheets are left out. The dialog
  says so when the document uses them.
- The picture will not match the viewport pixel for pixel: shadows, reflections and glass are
  traced, and the raster effects (bloom, colour grade) are not applied.
- On the CPU it is slow. On four cores, a 1280×720 frame of The Lantern Court took about two
  minutes at 32 samples, so use a GPU for video.

The SDK's Rust crates are not on crates.io; this nested workspace depends on them via
in-repo path dependencies under `../../crates/`.

### Wayfarer showcase

**Wayfarer: A Mechanical Evolution** is a 24 second sample made for Film export: a clockwork
automaton that takes four forms, one every six seconds, in a canyon, on dunes, on a basalt coast
and under water. It is built by `scripts/wayfarer`; `wayfarer.palette.ts` holds the finishes.

```sh
node scripts/wayfarer/generate.mjs                  # rewrite the seed after changing the generator
node scripts/wayfarer/stills.mjs out                # path trace one 960×540 still per act
```

The stills script sets each act's lens. The Export dialog has one aperture and focus distance for
a whole export, so set them by hand to match a shot:

| Act | Frame | Aperture | Focus distance |
| --- | --- | --- | --- |
| Canyon | 75 | 0.022 | 2.93 |
| Dunes | 270 | 0.007 | 3.79 |
| Coast | 450 | 0.006 | 6.94 |
| Reef | 630 | 0.009 | 3.33 |

Fine sand ripples and brushed metal need Open Image Denoise. The built-in A-Trous filter smooths
most of that detail away, so install `oidnDenoise`, or turn the denoiser off and use more samples.

## Limits of the sample viewport

The four older samples keep their pictures until you add 3D geometry to them. Edits change the
scene and its scripts exactly, but the picture can only approximate them, and says so in a label
over the viewport:

- On the desk lamp, the dial and base are cut-out layers. Moving the dial shows a rebuilt stem
  behind it. Knurl spacing is not redrawn, and rotation is shown as the ridges rolling.
- Also on the desk lamp, the other parts belong to the picture, so they cannot be moved, rotated
  or scaled from the viewport, the inspector or a prompt.
- In the other samples, object edits are not drawn at all.

`python3 scripts/viewport_plates.py` (numpy and ffmpeg) rebuilds the cut-out layers.

## Window

The desktop app uses the system window frame. On macOS its buttons sit over the app's title
bar (`src-tauri/tauri.macos.conf.json`); that layout has not been checked on a Mac. The smallest
supported window is 1024×700.

## Layout

```
src/                React UI; src/engine mirrors the Rust command bus for the browser preview
src/viewport3d/     scene compiler, renderer, timeline, picking and export for the 3D viewport
src-tauri/          desktop shell: IPC, project folders, keychain, MCP lifecycle
crates/studio-db    scene model, history, project files, sample projects
crates/studio-cmd   typed commands, transactional turns, script sync, scene checks
crates/studio-film  Film export: converts a compiled scene and path traces it
crates/studio-agent providers, role routing, budgets, keychain, agent loop and session memory
crates/studio-mcp   MCP server (also a headless binary)
fixtures/           scenarios that both engines must agree on
```

Regenerate the shared fixtures after changing command behaviour:
`UPDATE_FIXTURES=1 cargo test -p studio-cmd`, then `npm test`.

## MCP

The desktop app serves MCP on `127.0.0.1:7420/mcp` while "MCP over HTTP" is on under
Models, Permissions. Copy the session token from the `MCP :7420` pill and send it as a bearer
token. The token changes every run, and requests from browser origins are rejected.

Without the app:

```sh
cargo run -p studio-mcp -- --stdio --project /path/to/project
cargo run -p studio-mcp -- --http --project /path/to/project   # prints the token
```

## Security

- Keys are written to and read from the OS keychain by the Rust side only. They are bound to the
  endpoint host, never logged, and never stored in a project.
- Endpoints must use HTTPS, or HTTP on localhost.
- Models can send typed scene commands and request images, and the editing model or a vision
  model can be sent rendered frames of the scene. Their only file access is the project's notes file. They have no shell or
  general network tools, and do not choose where an image is sent or saved. Image requests go only to the
  configured Asset Generation endpoints. An image a provider returns by link is fetched over
  HTTPS (or from localhost) without your key.
- Per-turn and per-session spend caps are enforced in Rust, using the listed token prices and, for
  images, the cost the provider reports (the market price when a gateway bills your own upstream
  key and reports no charge). An image whose cost is not reported is not counted.

## Licensing

Motion Studio is MIT or Apache-2.0. `npm run licenses` prints the dependencies outside the usual
permissive set: five MPL-2.0 crates that Tauri itself requires, and the Geist and JetBrains Mono UI
fonts (OFL-1.1).
The static `.ttf` fonts under `public/fonts/` used by the 2D text renderer (Inter, Space Grotesk,
JetBrains Mono and Playfair Display) are also OFL-1.1.
On Linux the app also links the system's WebKitGTK and GTK, which are LGPL. The AppImage carries
copies of them; see the licence notes in
[docs/RELEASING.md](docs/RELEASING.md#licences).

Provider logos come from `@lobehub/icons-static-svg` (MIT), except the Featherless mark, which is
taken from its own site. Each provider's `logo` in `routing.json` picks one. They are trademarks of
their owners and are used only to identify each provider.

## Releases

A GitHub Actions workflow builds, signs and publishes installers for macOS, Windows and Linux.
Setup and secrets are in [docs/RELEASING.md](docs/RELEASING.md).

## Troubleshooting

A blank window on Linux usually means WebKitGTK cannot use the GPU. The app switches to
software rendering when there is no render node; to force it, run with
`WEBKIT_DISABLE_DMABUF_RENDERER=1`.

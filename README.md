# Motion Studio

A local-first desktop 3D studio built on the Motion SDK. You describe a change, it becomes a
typed, undoable edit to the scene and its TypeScript, and you can inspect it in Bot, Studio,
Nodes or Code view.

## Run it

Needs Node 20.19 or newer and a stable Rust toolchain (1.89 or newer).

```sh
npm ci
npm run dev          # browser preview at http://127.0.0.1:1420
npm run tauri dev    # desktop app with the Rust core
npm run tauri build  # release build and installers in target/release/bundle
```

Linux also needs the WebKitGTK and GTK development packages:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev libssl-dev libdbus-1-dev build-essential pkg-config
```

API keys on Linux need a Secret Service provider, such as GNOME Keyring or KWallet.

## Check it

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

## What is real and what is sample

| Area | State |
| --- | --- |
| Typed commands, undo, branches, turn revert, TypeScript sync | Real, in Rust and mirrored in TypeScript |
| Project folders (`project.motion.json` plus `scene/`) | Real in the desktop app |
| API keys in the OS keychain | Real in the desktop app; the browser preview never accepts a key |
| Model providers (OpenAI-compatible, Anthropic, Gemini), routing, budgets, retry | Implemented and tested against fake servers; **not yet run against a live provider** |
| Image assets (textures, material maps, skies, decals, reference sheets) | Implemented and tested against fake servers; **not yet run against a live gateway**. Desktop app only. Saved to the project, not yet drawn in the sample viewport |
| MCP over stdio and `127.0.0.1:7420` | Real |
| Viewport | **Pre-rendered sample images** with live adjustments. There is no 3D renderer yet |
| Four-view sheet | A reference image that is not re-rendered after edits. The checklist beside it is computed from the scene data |
| GLB, USD and MP4 export | Not implemented. TypeScript bundle export works |

When no model can be used, prompts are handled by a small set of built-in rules, and the reply
says why. They understand edits such as "brass roughness 0.4", "knurl pitch 1.2 mm",
"move the softbox left" and "AO 0.6".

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
- The browser preview never generates images, and the MCP server does not offer the tool.

## Scripts and export

Modifiers added or changed in Studio are written to the main script under `modifiers`, and editing
that entry changes the stack. Export writes one `.scene-bundle.ts` module: package imports at the
top, the project's scripts in dependency order, one default export, and a `sceneState` constant
with the transforms and materials at the time of export. Running it needs `@motion-sdk` packages
that provide the names the sample scripts import, which the published 0.8.0 packages mostly do not.

## Limits of the sample viewport

Edits change the scene and its scripts exactly, but the picture can only approximate them, and
says so in a label over the viewport:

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
src-tauri/          desktop shell: IPC, project folders, keychain, MCP lifecycle
crates/studio-db    scene model, history, project files, sample projects
crates/studio-cmd   typed commands, transactional turns, script sync, scene checks
crates/studio-agent providers, role routing, budgets, keychain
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
- Models can send typed scene commands and request images. They have no file, shell or general
  network tools, and do not choose where an image is sent or saved. Image requests go only to the
  configured Asset Generation endpoints. An image a provider returns by link is fetched over
  HTTPS (or from localhost) without your key.
- Per-turn and per-session spend caps are enforced in Rust, using the listed token prices and, for
  images, the cost the provider reports (the market price when a gateway bills your own upstream
  key and reports no charge). An image whose cost is not reported is not counted.

## Licensing

Motion Studio is MIT or Apache-2.0. `npm run licenses` prints the dependencies outside the usual
permissive set: five MPL-2.0 crates that Tauri itself requires, and the Geist fonts (OFL-1.1).
On Linux the app also links the system's WebKitGTK and GTK, which are LGPL. The AppImage carries
copies of them; see the licence notes in
[docs/RELEASING.md](docs/RELEASING.md#licences).

## Releases

A GitHub Actions workflow builds, signs and publishes installers for macOS, Windows and Linux.
Setup and secrets are in [docs/RELEASING.md](docs/RELEASING.md).

## Troubleshooting

A blank window on Linux usually means WebKitGTK cannot use the GPU. The app switches to
software rendering when there is no render node; to force it, run with
`WEBKIT_DISABLE_DMABUF_RENDERER=1`.

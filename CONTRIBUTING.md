# Contributing to Motion SDK

Thanks for helping. Motion SDK is a Rust/wgpu 3D engine for AI agents, with a typed TypeScript SDK (`@motion-sdk/scene`) and docs at [motionsdk.dev](https://motionsdk.dev). Small, focused pull requests get reviewed fastest.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). To report a security problem, use [SECURITY.md](SECURITY.md), not a public issue.

## Before you start

- **Bugs and small fixes:** open a PR directly, or an issue first if you are unsure.
- **Features:** open a feature request first. [AGENTS.md](AGENTS.md) says to *discuss first* before renaming or reshaping a public spec field, adding a dependency to `motion-sdk-spec`, or changing a design principle. Read its Principles and Rules sections; they are the rules maintainers review against.
- Issues labelled [`good first issue`](https://github.com/brainfish-ai/motion/labels/good%20first%20issue) and [`help wanted`](https://github.com/brainfish-ai/motion/labels/help%20wanted) are good places to start.

## Dev setup

You need:

- Rust (stable). `rust-toolchain.toml` pins the channel and adds `rustfmt` and `clippy`. Add the browser target with `rustup target add wasm32-unknown-unknown`.
- Node 24 and npm.
- For the Rust tests that render: a Vulkan, Metal or DX12 adapter. Without one, GPU tests skip. CI runs them on software Vulkan (Mesa lavapipe); set `MOTION_SDK_REQUIRE_GPU=1` to make a missing adapter a failure, as CI does.
- For MP4 export: a C++ compiler (OpenH264 is built from source) and optionally `nasm`.

```bash
git clone https://github.com/brainfish-ai/motion && cd motion
npm ci
npm run build:wasm   # wasm-bindgen + wasm-opt; downloads pinned tools on first run
```

## Checks to run before you push

CI runs all of these. Run the ones that match what you changed.

**Rust**

```bash
cargo fmt --all                                            # required, CI runs `cargo fmt --all --check`
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo test -p motion-sdk-spec --no-default-features --locked   # the lean player build
```

- Changed spec types? Regenerate the schema and the TS types, and commit both: `UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema && npm run gen:types`.
- Intentional visual change? Regenerate goldens with `UPDATE_GOLDEN=1 cargo test -p motion-sdk-render --test golden` (and `-p motion-sdk-export --test golden`), then look at the result before committing it.
- The per-frame CPU path must stay allocation-free, and shaders must pass both naga and Chrome's Tint.

**TypeScript SDK** (`packages/scene`)

```bash
npm run gen:types -- --check
npx tsc -p packages/scene && npx tsc -p examples/ts && npx tsc -p packages/plugin-img2scene
node scripts/gen-docs-ts.mjs --check
npm run test:scene && npm run test:plugins
```

Agents and examples write scenes as typed TypeScript through `@motion-sdk/scene`. Every example in `examples/` must validate with zero issues.

**Browser bundles, apps and e2e**

```bash
npm run build:wasm
npm run typecheck
npm run size                       # bundle sizes against the caps below
npm run build && npm run test:e2e  # Playwright, headless Chrome (WebGPU on SwiftShader, and WebGL2)
```

**Docs site** (`apps/docs`)

```bash
npm run check -w @motion-sdk/docs    # docs cover the spec, CLI and error codes; examples are formatted
npm run build -w @motion-sdk/docs    # static export; needs the wasm bundles from build:wasm
npm run dev -w @motion-sdk/docs      # local site on port 5400
```

## Publish a demo on /demos

The demos on https://motionsdk.dev/demos are listed in `apps/docs/lib/demos.mjs`. To add one:

1. Write the scene as a typed example in `examples/ts/<id>.ts`, with a default or `scene` export. It must validate with zero issues, like every example in `examples/`.
2. Add an entry to `demos` in `apps/docs/lib/demos.mjs` with `id`, `title`, `category`, `description`, `href` and `poster`. If the scene file is not `examples/ts/<id>.ts`, set `file` to its path under `examples/ts/` without the `.ts`, for example `file: "cpp-styles/535-isometric-pixel"`. Set `aspect` for a portrait demo, and `caption` for text under the stage.
3. Generate the scene JSON and source copy that the site serves:

```
node apps/docs/scripts/prepare.mjs
```

This writes `apps/docs/public/demos/<id>.json` and `<id>.ts.txt`. It also runs before dev and build.

4. Render the poster. Run prepare first, then:

```
MOTION_SDK=target/release/motion-sdk npm run render-demos -w @motion-sdk/docs <id>
```

The poster is a looping GIF, or a WebP still at 2x the card size when `poster` ends in `.webp` and `still` gives the second to render. Commit the poster at the path in the entry, under `apps/docs/public/`.

5. Make the sharing card:

```
cd apps/docs && node scripts/og-site.mjs <id>
```

This writes `apps/docs/public/og/demos/<id>.jpg`. Set `OG_CHROME` to a Chrome binary if Playwright's browser is not installed.

6. Check it:

```
npm run check -w @motion-sdk/docs
```

`apps/docs/lib/demos.test.mjs` fails if demo ids repeat, if a live demo has no typed scene in `examples/ts/`, or if the poster, sharing card, video or music file is missing or empty.

Film demos are for a scene too heavy for the live stage. Instead of a live scene, set `video: { src, poster, width, height }` to a committed MP4 and its still, plus `source` linking the scene on GitHub and `facts` listing how it was made. The card `poster` is a WebP still from the film, and the engine never loads for it. A film demo needs no `examples/ts/<id>.ts` file for the test above, but its video, video poster and sharing card must be committed.

## Size caps

Every browser bundle has a hard cap in [`size-limit.json`](size-limit.json), and CI fails a build that goes over. **Do not raise a cap in a PR.** If your change needs more room, shrink something else, or open an issue to discuss it first. Maintainers decide cap changes.

| Bundle | Cap |
| --- | --- |
| `@motion-sdk/core` JS (gzip) | 11,000 B |
| Player, WebGPU (brotli) | 272,000 B |
| Authoring, WebGPU (brotli, lazy) | 475,000 B |
| WebGL2 fallback (brotli, lazy) | 950,000 B |
| WebXR, WebGPU / WebGL2 (opt-in) | 272,000 B / 950,000 B |
| Splats, WebGPU / WebGL2 (opt-in) | 500,000 B / 975,000 B |
| Physics, WebGPU / WebGL2 (opt-in) | 550,000 B / 1,050,000 B |

Some margins are very thin (a few hundred bytes), so a small change can trip a cap. [`size-budget.json`](size-budget.json) holds the lower targets we work toward. `npm run size` prints where each bundle stands.

## Licence and sign-off (DCO, no CLA)

Motion SDK is licensed `MIT OR Apache-2.0` (see `license` in `Cargo.toml` and the `package.json` files). Contributions are accepted under the same terms. There is **no CLA**. Instead we use the [Developer Certificate of Origin](https://developercertificate.org/): every commit must carry a `Signed-off-by` line that matches the commit author.

```bash
git commit -s -m "fix(render): clamp the shadow bias"
```

If you forgot: `git commit --amend -s --no-edit` for the last commit, or `git rebase --signoff main` for a branch.

Only contribute work you have the right to submit:

- Original work, or work under a licence compatible with `MIT OR Apache-2.0` and commercial use. No GPL or non-commercial code or assets.
- Assets (models, textures, images, fonts, audio) must come with their source and licence. Add a `LICENSE.md` next to them, like the folders under `apps/docs/public/showcase/`. Don't commit frames, clips or art taken from someone else's work.
- Label anything AI-generated (an asset, an image, a dataset) in the PR and in its `LICENSE.md`.
- Don't link GPL or patent-encumbered encoders by default. OpenH264 stays behind the `openh264` feature, and ffmpeg is only ever run as an external binary.

## Pull request flow

1. Fork the repo (or branch, if you have write access) and branch from `main`. Use a short name such as `fix/shadow-bias` or `feat/ik-pole-mix`.
2. Make small commits with a conventional, lowercase subject (`fix(render): ...`, `feat(spec): ...`, `docs: ...`, `chore: ...`). Each commit should build and pass tests. Sign them off (`-s`).
3. Run the checks above that match your change. Include screenshots or a short clip for anything visual, and say which backend you tested (WebGPU, WebGL2, native).
4. Open a pull request against `main` using the template. Open it as a draft while it is in progress. One PR per change.
5. CI must pass. The required check is `ci ok`, which rolls up formatting, clippy, tests, export, the browser build with size caps, Playwright, the docs build and the TypeScript SDK checks. A first-time contributor's workflows need a maintainer to approve the run.
6. Resolve every review conversation. A maintainer merges with a merge commit once it is approved and green. Don't force-push over review comments you haven't answered; pushing fixes on top is fine.

## Reporting bugs and asking for features

Use the [issue forms](https://github.com/brainfish-ai/motion/issues/new/choose). For a rendering bug, give the backend (WebGPU, WebGL2 or native), the browser and OS, and a minimal scene. New issues get `needs-triage` until a maintainer has looked at them.

Questions about using Motion SDK are best answered by the [docs](https://motionsdk.dev/docs).

# Changelog

Notable changes to Motion SDK. Versions follow semver; while we are on 0.x, a change to how existing scenes look is a minor release.

## 0.1.3 (2026-12-09)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.3 on npm. No engine, spec or API changes: scenes render exactly as in 0.1.2. This release ships the prompt library colour fixes to motionsdk.dev, plus faster CI and README badges.

### Fixed: prompt library colours and realism

- **Each reference scene is coloured for what it depicts.** The shared art direction had pushed one ink, bone and vermilion palette onto every scene, so physical subjects looked wrong (a red unboxing liner, black lagoon and harbour water, bone-white city towers, a flat red disc for the desert sun). 17 scenes now use real-world albedo and materials (paperboard, foam, aluminium, amber liquid, maple, brass, steel, concrete, sand, grass, teal and turquoise water), light temperatures that match the time of day, and backgrounds that belong to the subject: a warm grey sweep for products, sky backgrounds outdoors, blue hour and night blue at night. Graphics, slides and data scenes keep the brand palette.
- **`unboxing-lid-reveal` is rebuilt** as an open paperboard box with a charcoal foam tray and an aluminium hub. The old puck clipped through its liner.
- **Slides read as white paper again.** `slide-wakes-up` and `deck-flythrough` use an unlit printed face, and studio fog drops to 0.01 in product and slide scenes (heavier fog greyed the subject and hid the black phone in `product-spec-slide`).
- **The copy-paste prompts carry the fix.** The shared art direction now has two halves, graphics (brand palette) and physical subjects (plausible albedo ranges, metal, glass and water values, background, light temperature and fog rules), and 17 briefs are rewritten with the new colours and avoid lists. `/prompts` shows the brand palette and the real-world material swatches side by side, and 23 posters are re-rendered.

### Changed: CI and README

- **Faster pull request CI** (about 4 minutes warm, from 18 to 21): wasm bundles build on parallel runners with a content-hashed cache, 15 e2e shards start as soon as the bundles exist, Rust tests run under cargo nextest in two partitions, and exports are split over two runners. Same tests, size caps and goldens, except the WebGL2 `film()` scrub test, which still runs on WebGPU. Only `ci ok` is required, as before.
- **README badges** for CI, npm versions and downloads, licence, Agent Skills, docs and X.

## 0.1.2 (2026-12-08)

`@motion-sdk/scene` and `@motion-sdk/core` 0.1.2 on npm. This release changes how scenes that rely on defaults look, so read the migration note below. The 0.x policy above would call that a minor release; it ships as 0.1.2 to keep the launch-week version numbers.

### Changed: better-looking defaults (visual change)

Scenes that set these fields explicitly render exactly as before. Scenes that relied on the defaults change:

- **`lighting.rig` defaults to `auto`.** `auto` is `studio_soft` while the scene has no `lighting.lights` of its own, and no rig once it does. Before, `studio_soft` was always added on top of custom lights, which greyed dark floors and threw extra shadows. Naming a rig still adds it to custom lights.
- **Plain non-metal materials default to `specular` 0.5** (F0 0.02 head-on, half the grazing reflection). Before, the default was 1 (F0 0.04), which turned dark floors grey at low camera angles under bright reflections and back lights. Material presets and materials read by `readGltf` still use 1. Metals are unaffected.
- **Water reflects like water for direct light too.** The sun's glint on a `water` material now uses water's F0 0.02, as its reflections already did, instead of the material's IOR 1.5 and `specular`, which roughly halves sea glare.
- **Open water fades out at its rim.** A water plane at least 100 units across fades into the sky or background along a circle near its edge instead of ending in a hard, square line. Smaller planes, such as pools and wet roads, and flood surfaces are unchanged.
- **Splats fade into `environment.fog`** like meshes do. Before, fog skipped splats.

`post.tone_mapping` still defaults to `neutral`. The docs and skills no longer suggest `agx` as a fix for washed-out scenes: AgX lifts blacks and dulls warm whites and saturated accents, so keep it for neon and fire.

### Added

- Splat look controls on `splats`: `exposure` (stops), `saturation`, `tint` and `fog` (`false` opts a cloud out of the scene fog). They apply at draw time, to baked and loaded splats alike, without re-baking.
- `"auto"` in `LightRig`.

### Added: docs, skills and prompts

- **Prompt library redo.** `/prompts` now has 34 copy-paste prompts in 8 categories, including a slides and presentations category, one shared art direction for every reference scene, and a poster rendered by our own CLI for each. The reference scenes build their own lights, so they no longer need `rig: null`.
- **20 Agent Skills** for `npx skills add brainfish-ai/motion`: overview, product showcase, data viz, slides, physics, splats and worlds, web embed, three.js migration, camera, look-dev, motion, export, debugging and more, plus two new migration skills, **Remotion to Motion** and **HyperFrames to Motion**. Skills now keep `neutral` tone mapping except in neon and fire examples.
- **Learn section and Start page.** Nine in-depth articles under `/docs/learn` (agent-built product scenes, headless 3D video in CI, Blender to Motion SDK, MCP with Claude, Cursor and ChatGPT, physics and splats, why LLMs get three.js scenes wrong, deterministic rendering, one renderer for WebGPU, WebGL2 and native, and a comparison with three.js and Blender) and a 5-minute `/start` guide, each with diagrams, FAQ and structured data, all listed in `llms.txt`. `/start.md` is the same guide as Markdown.
- **X link** in the site header.
- **Search discovery.** `sitemap.xml` has `<lastmod>` per page, and every production deploy pings IndexNow (Bing, Yandex and others) with the sitemap URLs.
- **Docs now say the packages install from npm.** `npm install @motion-sdk/scene @motion-sdk/core`. `@motion-sdk/mcp` is still repository-only.

### Migration: getting the old look back

- Old rig behaviour next to custom lights: set `"lighting": {"rig": "studio_soft", ...}`.
- Old reflections on a plain material: set `"specular": 1` on it.
- Unfogged splats: set `"fog": false` on the `splats` node.
- There is no switch for the water rim fade or the water F0. To keep a hard edge, make the plane smaller than 100 units, or hide the edge with geometry or fog.

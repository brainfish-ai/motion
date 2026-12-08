# Changelog

Notable changes to Motion SDK. Versions follow semver; while we are on 0.x, a change to how existing scenes look is a minor release.

## Unreleased

### Changed: better-looking defaults (visual change, semver-minor)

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

### Migration: getting the old look back

- Old rig behaviour next to custom lights: set `"lighting": {"rig": "studio_soft", ...}`.
- Old reflections on a plain material: set `"specular": 1` on it.
- Unfogged splats: set `"fog": false` on the `splats` node.
- There is no switch for the water rim fade or the water F0. To keep a hard edge, make the plane smaller than 100 units, or hide the edge with geometry or fog.

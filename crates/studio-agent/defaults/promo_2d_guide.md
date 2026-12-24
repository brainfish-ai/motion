# 2D Launch-Promo Storyboard Workflow (48s)

Use this workflow when asked to build a kinetic 2D launch video, montage, or promo sequence.

## 1. Visual System
- Clean editorial palette: solid hex fills, pure white or warm paper (`#fbf9f4` / `#ffffff`), light gray (`#ebe6db` / `#e5e7eb`), dark gray (`#17181c` / `#2e323b`), electric-blue (`#1d5cff`) UI accents.
- Typography: crisp sans-serif (`space_grotesk`, `inter`, `inter_bold`) and mono (`jetbrains_mono`) for metrics, paths, and frame readouts.
- Avoid purple gradients, neon glow, or rainbow bars.

## 2. Asset Pipeline: Style Seed First, Then Batch
1. Generate a style-seed plate first (for example `kind: "concept"` or `"decal"`) defining palette, ink weight, shading style, and composition.
2. Call `generate_asset_batch` with `seed_ref` (or `style_seed`) so the seed path is automatically injected into every plate's `refs` (respecting `assets.max_refs` in `routing.json`).
3. Keep flat raster plates (15 to 25+ illustrations, sketch/final pairs, character variations) on flat 2D planes inside `assets/` for fast montage cuts, wipes, and grid layouts.
4. For hero marks, icons, UI illustrations, and editable SVG revisions, call `generate_svg` (uses the configured `svg_gen` gateway role for text-to-SVG, image-to-SVG, and SVG editing, writing sanitized SVG files to `assets/` with path-count metadata, and automatically falls back to local `vtracer` for raster sources when offline). For direct offline PNG-to-SVG vectorization, call `vectorize_asset`:
   - `preset: "outline"` for clean stroke paths (`fill="none"`) ready for draw-on reveals.
   - `preset: "illustration"` for flat multi-color vector regions with configurable `max_colors`, `filter_speckle`, and `curve_precision`.
   - `preset: "logo"` for crisp monochrome marks.

## 3. Recommended 48s Beat Sheet (120 BPM, 24 FPS, 1152 Frames)
Beat interval at 120 BPM is 0.5s (12 frames); a 4-beat bar is 2s (48 frames).
- **0s to 4s (Hook):** Stroke-to-fill headline reveal, crisp dark/light prompt pill, fast hard cuts on every beat across 2 to 3 raster teaser plates.
- **4s to 12s (Outline Draw-On):** Vectorized `outline` SVG plate traced in with electric-blue selection bounding box, corner handles, and subtle anchor nodes.
- **12s to 22s (Montage & Style Consistency):** Grid of 4 to 8 Nano Banana 3 raster plates derived from the same style seed via `refs`, cut hard on beat markers (`flash` / `wipe` / `whip` transitions only).
- **22s to 30s (App / Browser Frame):** Minimal light/dark panel frame showing the agent prompt pill, linear/circular progress bar, animated cursor click path, and toast pop-in.
- **30s to 38s (Sketch-to-Final Wipe):** Side-by-side or wipe reveal pairing sketch linework with its colored final plate.
- **38s to 44s (Metrics & Velocity):** Clean metric pills with animated counters, crisp mono readouts, minimal accent bars.
- **44s to 48s (800% Vector Zoom End):** Zoom smoothly into a vectorized SVG plate to prove razor-sharp edges, then lock on the final title mark.

## 4. Runtime Compatibility Notes
- `@motion-sdk/core` 0.8.0 supports shot transitions `flash`, `fade`, `wipe`, and `whip` only (do not emit `dissolve` or `dip`).
- Do not emit `html` nodes; compose all frames with `shape`, `text`, `svg`, and flat textured `plane` nodes.
- Keep `group.clip` usage simple on static 2D scenes until `@motion-sdk/core@0.8.1` lands.

## 5. Verification Loop
- After building each major act, call `render_preview` with `view: "hero"` (or front/ortho camera at the active frame) to verify legibility, contrast, alignment, and empty margins.
- Confirm beat markers match shot durations (`sum(shots.duration) * fps == timeline.frames`).

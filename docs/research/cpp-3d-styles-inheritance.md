# Research: inheriting building blocks from cpp-3d-styles

**Status:** research only — no engine or package changes in this branch.  
**Sources:** [petergpt/cpp-3d-styles](https://github.com/petergpt/cpp-3d-styles) (MIT, © 2026 petergpt and contributors; Peter Gostev / @petergostev), cloned locally for this study; Motion SDK at `main` (post `#222`).  
**Credit line for any future port:** *Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.*

## Goal

Decide what Motion SDK should **inherit natively into its library** from cpp-3d-styles so that ~12 planned iconic looks (and future styles) become cheap to author — before rebuilding those looks as scenes.

Target looks (recipe numbers):

| # | Style |
|---|--------|
| 535 | Isometric pixel art |
| 534 | One-bit ordered dithering |
| 227 / 601 | Handcrafted low poly / Low-poly landscape |
| 536 | Hidden-line wireframe |
| 449 / 496 | Editorial / comic halftone |
| 136 | Cel shading |
| 526 | Engineering blueprint |
| 475 / 489 | Hand-inked cel / cinematic anime |
| 553 | Digital glitch |
| 271 / 241 | Tilt-shift miniatures / miniature diorama |
| 533 | Colour ASCII art |
| 503 | Wet streets at night |
| 473 | Chinese ink wash |
| 370 | Claymation |

## Method

1. Read shared `film.hpp` (CPU rasteriser / ray helpers used across studies) and classic shared headers (`studio.h`, `atelier.h`, …).
2. Mine all **630** recipe JSON files under `skills/code-to-video-cpp/library/recipes/` (mechanism, form, surface, optics, timing, tags, aliases, entry keep/shared/change).
3. Scan all **255** source trees under `library/source/` (125 classic groups covering recipes 1–500, four variants each; 130 self-contained extension builds 501–630) with regex / AST-ish token searches over `.cpp`/`.hpp`/`.h`.
4. Cross-check the Code to Video (C++) skill (`SKILL.md`, `scripts/styles.py`, `references/atlas.md`) and the recipe JSON shape returned by `styles.py show --json`.
5. Map clusters onto Motion’s real APIs (`stylise`, `pixel_art`, toon/flat/outline, `post.passes`, outdoor `custom_shader`, `@motion-sdk/shader`, DOF, film `wet`, size-limit caps).

**Caveats**

- Recipe **text** is the best per-style signal (every recipe has a full brief). Shared classic source trees attribute code hits to four siblings, so code counts are “source-dir prevalence,” not independent recipe counts.
- Loose English (“rim”, “band”, “boil”) over-fires; refined patterns below favour look-specific language. Code prevalence is listed alongside.
- cpp-3d-styles draws on a **CPU software rasteriser**. Motion is a GPU scene graph. Inheritance means **portable look primitives and agent workflows**, not a film.hpp port.

---

## 1. What film.hpp already is

Extension and many classic studies share a small CPU film stack (example: `library/source/81/film.hpp`, ~330 lines). Recurring primitives:

| Primitive | Role |
|-----------|------|
| `V`, `noise` / `noise3` / `fbm` / `fbm3`, `RNG` | Deterministic noise and colour math |
| `Frame` (+ `blur`, `half`, `write` with dither) | Image buffer + cheap bloom pyramid |
| `Mesh` (`grid`, `globe`, `oval`, `loft`, `tube`, `strut`) | Procedural geometry |
| `Lens` / `Axes` / `path` / `cat` / `bez` | Camera and curves |
| `Buffer::paint` | Triangle raster into a depth / barycentric buffer |
| `Shadow` (+ PCF-like taps) | Shadow map |
| `print(Frame&, bloom, vign, exp, grain)` + `stock` | Tonemap + multi-scale bloom + vignette + grain |
| `spot` | Soft additive / mix discs (lamps, glows) |

**Code prevalence across 255 source dirs** (regex on concatenated sources):

| Pattern | Dirs |
|---------|------|
| `Shadow` | 219 |
| `fbm` / `noise` | 219 |
| `Lens` | 200 |
| `print(` finish | 163 |
| `Mesh` loft/tube/globe/grid | 157 |
| contour / `nib` / `Stroke` | 125 |
| `Frame::blur` | 107 |
| dither / Bayer-ish | 44 |
| depth-edge-ish | 23 |
| glyph / ASCII charset | 8 |
| glitch | 2 |

Motion already covers most of this stack at GPU quality (PBR + PCF shadows, bloom, grain, vignette, procedural meshes in `@motion-sdk/scene/model`, noise in materials / `@motion-sdk/shader`). The **inheritance win is not film.hpp itself** — it is the **screen-space print language**, **edge/line extractors**, **timing conventions**, and the **agent recipe workflow** built on top.

---

## 2. Technique clusters (630 recipes)

Counts are **recipe text** matches with tightened patterns unless noted. Example IDs are illustrative; full ID lists were generated into the mining run (not committed).

### Lighting / shading

| Technique | Recipes (text) | Code dirs | Example IDs | Notes |
|-----------|---------------:|----------:|-------------|-------|
| Soft / wrap / subsurface fakes | ~53 | high (wax/translucent mats) | 9, 12, 60, 370 | Wax, thin leaves, wrap light |
| Explicit cel / toon / stepped bands | ~11–12 | many share stepped shade helpers | 136, 489, 535, 519 | Narrow “cel” language; broader “ramp/shade side” language is common in Graphics |
| Specular / sheen / glints | ~34 | common | 136, 200, 601 | Often paired with wet or metal |
| Shadow maps | (ubiquitous in code: 219) | 219 | — | film.hpp `Shadow` |
| AO / cavity language | ~12 | — | 43, 139, 296 | |
| False colour / spectral | ~13 (light facet) | — | recipe.light = `False colour` | Facet, not free text |
| Matcap / lit-sphere | ~0 | ~0 | — | Almost unused as named technique |

**Structured facets (all 630):** light = Studio 141, Daylight 139, Reflected 60, Sunset 48, Backlit 47, Transmitted 47, Emissive 39, Chiaroscuro 35, Night 28, …

### Edge / line extraction

| Technique | Recipes | Code dirs | Example IDs | Target overlap |
|-----------|--------:|----------:|-------------|----------------|
| Depth / normal discontinuity ink | ~30 | ~23 | 136, 449, 475, 535, 536, 601 | Cel, halftone, hand-inked, iso pixel, hidden-line, low-poly |
| Hatching / cross-hatch / speed lines | ~24 | — | 50, 88, 496, 526 | Comic, blueprint |
| Variable-pressure ink strokes | ~18 | contour/nib ~125 | 475, 81, 95 | Hand-inked |
| Hidden-line / wire / CAD linework | ~5 | — | 511, 525, 526, 536, 552 | Blueprint, hidden-line |
| Object-ID edges | ~0 named | — | — | Rare as named; often implicit via material tags |

### Screen-space print

| Technique | Recipes | Code dirs | Example IDs | Target overlap |
|-----------|--------:|----------:|-------------|----------------|
| Paper fibre / rice paper | ~14 | — | 81, 88, 95 | Ink wash family |
| Halftone / comic dots | ~9–14 | low name hits | 449, 496, 533 | Editorial + comic |
| Ordered / 1-bit dither | ~1–3 (+ 44 dirs mention dither) | 44 | 534 | One-bit |
| Pixel grid / isometric pixel | ~3 named | — | 234, 534, 535 | Iso pixel, 1-bit |
| ASCII / glyph cells | ~1 | 8 | 533 | ASCII |
| Riso / misregistration | ~1–2 | — | 470 | Adjacent print look |
| Glitch / channel tear | ~5 | 2 | 553 | Glitch |
| Line boil / alive line | ~4 | — | 266, 428, 568 | Hand-drawn timing |
| Posterize / limited palette (named) | few | — | 508, 535 | Often implied by ramps |

### Colour / grade / finish

Bloom / glow language ~17–50 depending on breadth; film.hpp `print` supplies bloom+vignette+grain in **163** dirs. Wet-street / puddle reflection language ~14 (incl. 503). Ink-wash / Shuimo / dilute brush ~44 (incl. 473). Clay / plasticine / fingerprint ~22 (incl. 370).

### Camera & timing

| Technique | Signal | Count | Target overlap |
|-----------|--------|------:|----------------|
| Track / push / orbit / pull (facet) | `recipe.camera` | Track 148, Push in 129, Orbit 79, Pull back 73, Locked 34, Change focus 7 | — |
| Isometric / orthographic language | text | ~34 | 526, 535 |
| Tilt-shift / focus plane | text | ~6 | 271, 241 |
| DOF / bokeh / focus pull | text | ~15 | 271, 241 |
| Animate on twos / held poses / smear | text | ~12 | 370, 475 |

### Geometry generators

| Technique | Recipes | Code dirs | Notes |
|-----------|--------:|----------:|-------|
| Loft / tube / sweep / grid | high in form text; **157** dirs call Mesh builders | film.hpp generators |
| Low-poly / faceted | ~14 | — | 227, 601 |
| Clay slab / travelling volume | ~22 | — | 370 |
| Voxel / blocky | ~3 | — | rare |
| SDF / CSG language | ~5 | — | occasional |

### Compositing

| Technique | Recipes | Notes |
|-----------|--------:|-------|
| Multi-pass / save depth then overprint | ~16 | 449 editorial halftone |
| Planar / second-camera reflection | ~12 | 503 wet streets |
| Hybrid ray / sphere march language | ~6 | minority |

### Families (all 630)

Optics 78, Cinematography 67, Graphics 64, Materials 60, Painting 60, Nature 46, Architecture 42, Science 41, Sculpture 39, Print 32, Textile 26, Surrealism 24, Puppetry 23, Atmosphere 16, Paper 12.

---

## 3. How agents pick a style today (cpp-3d-styles)

### Skill flow

`skills/code-to-video-cpp/SKILL.md`:

1. **Find** — `python3 scripts/styles.py find "…"`, `show N`, filters (`--simple`, `--classics`, school/family).
2. **Open** — `code N` (entry points), `extract N ./study` (editable C++), `sample N` (clip).
3. **Adapt** — keep the technique (`entry.keep`), change the subject (`entry.change` / `transfer`); prove the hardest beat in motion; review.

The atlas (`references/atlas.md`) stresses: search by **construction / light / timing**, not by the new plot; confirm by watching action; carry two visible properties across a subject change.

### Recipe JSON schema (agent-facing)

Each `library/recipes/<n>.json` is a look card, not a scene document. Important fields:

```text
id, number, style, title, action, mechanism, risk, transfer
collection
recipe: {
  family, mood, scale, camera, movement, light,
  tags[], signature, form, surface, optics, timing,
  frame, check, bypass, source
}
entry: { keep, change, shared, start, main }   # file:line anchors into C++
visual: { hue, colour, brightness, saturation, palette[5], motion, … }
optional: control, classic, extension, styleAliases[], simple, variant
```

`styles.py` indexes these in SQLite (`look`, `phrase`, `token`, `alias`, …) for fuzzy find. Extensions (501–630) ship self-contained trees; classics share a four-shot source folder.

### Should Motion ship an equivalent?

**Yes — as style presets + a thin skill, not as a second scene format.**

cpp-3d-styles recipes succeed because they separate:

- **Look identity** (`signature`, `mechanism`, `keep`)
- **Staging advice** (`form`, `risk`, `change`)
- **Facet search** (family / mood / camera / light / tags)
- **Concrete adapt anchors** (`entry.*`)

Motion already has the **executable** half (JSON scene + patches + validate + verify). What it lacks is a **catalogue of look intents** that resolve to scene helpers / post / materials without teaching every agent to rediscover `inked()` + `shading:"toon"`.

Recommended product shape:

1. **`@motion-sdk/scene/styles` (or `packages/styles`)** — pure TS, zero wasm: named presets that return `{ scenePatch | defineScene fragment, post, materials, camera, notes }`.
2. **`skills/motion-sdk-styles`** — find / show / apply (mirror `styles.py`), pointing at Motion docs and verify checks.
3. Optional later: MCP tools `styles.find` / `styles.apply` on `@motion-sdk/mcp`.

Do **not** require agents to emit C++ or a parallel runtime. Do **not** bloat the lean player: styles resolve to existing fields + opt-in bundles.

### Proposed Motion style-recipe format

```jsonc
{
  "id": "wet-streets-night",
  "version": 1,
  "title": "Wet streets at night",
  "credit": {
    "based_on": "cpp-3d-styles",
    "number": 503,
    "author": "Peter Gostev (@petergostev)",
    "license": "MIT",
    "notice": "Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed."
  },
  "signature": "A headlamp pulls a broken column of gold through long streaks on rain-blackened asphalt.",
  "facets": {
    "family": "Cinematography",
    "mood": "Dreamlike",
    "scale": "Street",
    "camera": "Locked",
    "movement": "Turn",
    "light": "Night",
    "tags": ["wet pavement", "neon", "reflection", "tram"]
  },
  "keep": [
    "Paired above/below cameras for planar road reflection",
    "World-locked asphalt aggregate with variable water thickness"
  ],
  "change": [
    "Vehicle / subject mesh and light colours",
    "Block dimensions; keep headlamp tied to the moving body"
  ],
  "risk": "Reflection should break over paint and lengthen in water while wheels stay planted.",
  "requires": {
    // loader hints — never raise lean/authoring caps; pick opt-in bundles
    "bundles": ["authoring"],          // stylise / passes if needed
    "features": ["film"]               // native-only wet/finish when applicable
  },
  "apply": {
    // Concrete Motion bindings (validated scene fragments + helpers)
    "helpers": ["wetAsphalt()", "planarRoadReflection()"],
    "materials": {
      "road": { "preset": "asphalt", "wet": 0.85, "roughness": 0.25 }
    },
    "post": {
      "bloom": 0.55,
      "bloom_threshold": 0.9,
      "grade": { "contrast": 1.1, "shadows": "#05080f" },
      "chromatic_aberration": 0.02
    },
    "camera": { "projection": "perspective", "fov": 42 },
    "timeline": { "notes": "Hold head-on approach ~2s; swing reflection before signal change." }
  },
  "patches": [
    // optional RFC 6902 ops against a base scene id
  ],
  "verify": {
    // MoVer-style or custom checks the skill runs after apply
    "checks": ["stays_in_frame:tram", "custom:reflection_tracks_headlamp"]
  },
  "palette": ["#0a0c12", "#1a2230", "#c94a2e", "#2ec4b6", "#f0c14a"],
  "aliases": ["rain neon street", "wet asphalt night"]
}
```

**Apply semantics for agents**

1. `styles find "rain neon reflections"` → ≤3 cards with why.
2. `styles show wet-streets-night` → signature, keep/change, requires.
3. `styles apply wet-streets-night --to scene.json` → merges `apply.*`, emits patches, runs `validate`, optional `verify`.
4. Agent still authors **subject and blocking**; the style owns look machinery.

This mirrors cpp-3d-styles’ `keep`/`change` split while landing on Motion’s patch-native model.

---

## 4. Map to Motion SDK today

Legend: **Have** = usable now · **Extend** = small additive API on an existing path · **New** = new primitive or opt-in bundle.

### Already have (reuse first)

| Cluster | Motion today | Cite |
|---------|--------------|------|
| Bloom, grain, vignette, grade, exposure, chroma | `PostFx` | `crates/motion-sdk-spec/src/light.rs`, `composite.wgsl`, `bloom.wgsl` |
| Hatch, cross-hatch, luminance ink edges, paper, screen halftone, posterize+noise dither, boil, ramp | `post.stylise` + `inked()` | `crates/motion-sdk-spec/src/stylise.rs`, `composite.wgsl` `stylise()`, `packages/scene/src/index.ts` |
| Pixel grid, OKLab palette snap, Bayer dither, silhouette outline, majority vote | `post.pixel_art` + `pixelArt()` / `duskPalette` | `stylise.rs` `PixelArt`, `composite.wgsl` `pixel_art()`, `blit.wgsl` |
| Cel bands + flat shading + inverted-hull outline | `shading: "toon"|"flat"`, `bands`, `outline` | `material.rs`, `mesh.wgsl` `matte` / `vs_outline` |
| Orthographic camera | `camera.projection` + `height` | `camera.rs` |
| DOF (distance / focus node / aperture) | `post.dof` | `light.rs` `Dof` |
| Custom post WGSL | `post.passes` | `custom_post.rs`, `custom_post.wgsl`, feature `shader-graph` |
| Custom material WGSL | `custom_shader` / `shader_graph` | outdoor splice for WGSL hooks; `@motion-sdk/shader` `compileMaterial` / `compilePostPass` |
| Wet asphalt / finish maps (native) | `finish`, `wet` | `finish.rs`, film feature (not in browser bundles) |
| Procedural modelling | `@motion-sdk/scene/model` | Poly/Mesh, lathe, loft, SDF, … |
| Orbit / dolly-ish camera moves | camera moves + timeline | `motion-sdk-core` camera paths; controls in `@motion-sdk/core/controls` |
| Animate on twos (crude) | `easing: { steps: n }`, low fps export | `packages/scene` `steps()` |

### Extend (highest ROI)

| Cluster | Gap vs cpp-3d-styles | Where to extend |
|---------|----------------------|-----------------|
| Depth **and** normal discontinuity ink | `stylise.ink` is luminance-gradient only (`sty_l` in `composite.wgsl`) | Authoring `stylise` feature: optional depth/normal G-buffer samples or a cheap dual-tap depth proxy |
| Lighting-modulated / world-space halftone | Halftone is screen-locked; 449/496 wrap dots with form and light | `stylise.halftone` modes: `screen` \| `object` (needs normals or hatch_follow-like gradient) |
| Ordered 1-bit / stronger Bayer | `stylise.dither` is noise on posterize; `pixel_art.dither` is Bayer but palette-oriented | Shared Bayer matrix modes on stylise + pixel_art (`threshold`, `levels: 2`) |
| Variable line weight | Hull outline is constant width; stylise ink is uniform mix | Width from depth edge magnitude / distance; optional “nib pressure” |
| Tilted focus plane | `Dof` is a single distance/plane parallel to view | `dof.plane_normal` / Scheimpflug tilt (authoring or film) |
| Isometric pixel helpers | Ortho + pixel_art exist but no 2:1 iso framing helper | `@motion-sdk/scene` `isometricPixelCam()` + palette ramp materials |
| Toon preset honesty | `preset: "toon"` is unlit orange, **not** `shading:"toon"` | Docs + `cel()` helper that sets bands + outline + optional stylise ink |
| Animate-on-twos / boil coupling | `boil_fps` exists; no first-class “evaluate on twos” | Timeline helper or export flag; style recipes document it |
| Blueprint grid overlay | No drafting grid post | `post.passes` preset or stylise `grid` overlay (TS shader first) |

### New (opt-in or pure TS)

| Cluster | Why new | Placement | Bundle rule |
|---------|---------|-----------|-------------|
| Hidden-line / ID edge wireframe | Needs edge classification from depth+normal+ID, not just luminance | Opt-in **print** or **line** wasm bundle, *or* approximate via `custom_post` + ID overlay | Own cap; never raise authoring 475 kB |
| ASCII / glyph screen | Glyph atlas sampling differs from pixel_art palette snap | `@motion-sdk/shader` post preset first; promote if proven | Zero wasm until demanded |
| Glitch / tear / channel shift | Not in stylise | `compilePostPass` preset in `@motion-sdk/shader` | Zero wasm |
| Planar reflection helper | 503 pairs two lenses through water slope | Scene helper + optional mirror pass (render already has mirror-aware paths) | Prefer TS + existing mirrors; avoid authoring growth |
| Clay fingerprint / travelling lump | Deformation + wax SSS | `@motion-sdk/shader` material + morph/override recipe | Zero wasm; morph already in core |
| Speed lines | Comic motion | SVG/overlay nodes or post preset | Overlay already authoring-gated |
| Style catalogue + skill | Agent UX | `packages/styles` + `skills/motion-sdk-styles` | No wasm |

### Bundle / size constraint (hard)

From `size-limit.json` (do **not** raise any cap):

| Bundle | Cap (brotli) |
|--------|-------------:|
| webgpu lean | 272 000 |
| **webgpu authoring** | **475 000** (already ~473.7 — nearly full) |
| webgl2 | 950 000 |
| outdoor | 520 000 / 1 025 000 |
| physics / splat / xr | see `size-limit.json` |

**Rules for inheritance work**

1. Prefer **`@motion-sdk/shader` + `post.passes`** and **scene helpers** (0 wasm bytes).
2. Small stylise/pixel_art extensions must be measured; if authoring would exceed 475 kB, put them in a new **`webgpu-print` / `webgl-print`** (or reuse outdoor) with its own cap.
3. Material `custom_shader` WGSL splice stays **outdoor-gated** (`needsOutdoor`); don’t sneak lighting rewrites into authoring.
4. Native-only film/finish is fine for CLI export looks (503 wet, clay film) but browser styles need a WebGPU path.

---

## 5. Ranked inheritance list

Rank = (unlocks target looks) × (reuse across library) ÷ (bundle risk). Effort: **S** days-of-focus small · **M** multi-file · **L** new pass/bundle.

| Rank | Building block | Unlocks (targets) | Approx. recipe support | Live in | Effort | Bundle impact |
|-----:|----------------|-------------------|------------------------|---------|--------|---------------|
| 1 | **Depth + normal edge ink** (upgrade `stylise.ink`) | 136, 449, 475, 535, 536, 601 (+ many Print/Graphics) | ~30 text / ~23 code dirs | wasm `stylise` (`composite.wgsl`) if ≤475; else print bundle | M | **High risk in authoring** — measure first; fallback opt-in print bundle |
| 2 | **Style recipe catalogue + skill** (`keep`/`change`/`apply`) | All 12+; future styles | 630-shaped workflow | TS package + `skills/motion-sdk-styles` + docs | M | **None** (0 wasm) |
| 3 | **Cel / toon helper pack** (`cel()`, honest bands+outline+ink) | 136, 489, 535 | ~12 explicit; teaches the pattern for more | `@motion-sdk/scene` helpers + docs/skill | S | **None** |
| 4 | **Halftone modes** (light-aware / object-space) | 449, 496 | ~9–14 | extend `stylise.halftone` or shader post preset | M | Prefer shader preset; engine extend only if tiny |
| 5 | **Ordered 1-bit / Bayer stylise modes** | 534 (+ pixel looks) | 1–3 named; 44 dirs dither | extend `stylise` + `pixel_art` dither | S–M | Small; measure authoring |
| 6 | **Isometric pixel camera + ramp materials** | 535 | ~34 iso language | scene helpers + existing ortho/`pixel_art` | S | **None** |
| 7 | **Tilted DOF / focus plane** | 271, 241 | ~6–15 | extend `Dof` in authoring/film | M | Small if optional fields; else film-only |
| 8 | **Hidden-line / wireframe post** | 536, 526 | ~5 | new opt-in print/line bundle **or** `post.passes` approximation | L | **Must be opt-in** with own cap |
| 9 | **Glitch + ASCII glyph posts** | 553, 533 | ~5 + ~1 | `@motion-sdk/shader` `compilePostPass` presets | S–M | **None** until promoted |
| 10 | **Wet planar reflection helper** | 503 | ~12–14 | scene helper + existing mirrors / film `wet` | M | Browser: helper only; native may use film |

### Next wave (still valuable)

| Block | Targets | Where |
|-------|---------|-------|
| Ink-wash dilute / negative-space grade | 473 | stylise ramp + paper + material unlit washes; shader | 
| Clay / wax SSS + fingerprint noise | 370 | `@motion-sdk/shader` material + morph recipe |
| Blueprint grid overlay | 526 | post.passes preset |
| Variable nib pressure strokes | 475 | extend stylise ink width |
| Animate-on-twos / smear holds | 370, 475 | timeline helpers + style docs |
| Speed lines | 496 | overlay / SVG / post preset |
| Low-poly facet normals (flat shading kits) | 227, 601 | already `shading:"flat"` + model kit docs |

### What **not** to inherit into the engine

- film.hpp Mesh/Lens/Shadow/print — Motion already has GPU equivalents.
- Per-recipe C++ scene graphs — use Motion scenes + patches.
- Parkour’s optional Apple comparison footage/audio — **excluded** from the MIT grant; do not vendor or redistribute.
- Matcap as a first-class engine feature — near-zero recipe demand; use shader presets if needed.
- Raising any `size-limit.json` cap to fit print features into authoring.

---

## 6. Recommended build order

1. **Catalogue + skill (no wasm)** — define the style-recipe JSON schema above; seed 12 cards for the target looks with `keep`/`change`/`apply` bound to **today’s** APIs (`inked`, `pixelArt`, `shading:"toon"`, `dof`, outdoor/custom_post stubs). Ships agent value immediately.
2. **Pure TS helpers** — `cel()`, `isometricPixel()`, glitch/ASCII/`blueprintGrid` via `@motion-sdk/shader` + `post.passes`; document in look-dev skill.
3. **Measure authoring headroom** — brotli size after any stylise change; gate depth-edge / Bayer / halftone-object work on ≤475 kB or divert to `webgpu-print`.
4. **Extend stylise edges + dither** — depth/normal ink and 1-bit modes (unlocks the densest target cluster).
5. **Halftone object/light modes** — editorial + comic (449/496).
6. **DOF plane tilt** — tilt-shift pair (271/241).
7. **Opt-in hidden-line bundle** — only after post.passes prototype proves inadequate for 536/526.
8. **Wet reflection helper** — 503; lean on film `wet` natively and mirrors in browser.
9. **Clay / ink-wash material recipes** — 370/473 as shader+timeline styles.
10. **Regenerate goldens / film lint** only when engine pixels change; keep style catalogue examples validating via `examples.rs` / verify.

---

## 7. Licence and credit

- cpp-3d-styles is **MIT** (Copyright (c) 2026 petergpt and contributors). Include the copyright and permission notice when distributing copies or **substantial portions** (code, recipes, docs derived from it).
- Recommended credit in Motion docs / `THIRD_PARTY.md` / style cards:

  > Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.

- An earlier **MIT-0** grant exists for previously released material; prefer current MIT terms for new ports.
- **Parkour** (`films/parkour`): original C++ study is MIT; **Apple WWDC24 keynote footage and audio remain excluded**, including stacked comparisons. Do not ingest or ship that media. Motion ports should use original subjects only.
- Night Shift / Twelve Steps original films and scores are MIT under the films licence notes; still credit when adapting substantial technique write-ups.
- No GPL / patent-encumbered encoders: unchanged Motion policy.

---

## 8. Target look → building blocks (cheat sheet)

| Recipe | Need from Motion | Mostly |
|--------|------------------|--------|
| 535 Iso pixel | ortho 2:1 helper, pixel_art, 3-tone ramps, depth ink | Have + helper |
| 534 1-bit dither | Bayer/ordered threshold modes | Extend |
| 227 / 601 Low poly | `shading:"flat"`, sparse loft kits, warm light | Have + docs |
| 536 Hidden-line | depth+normal(+ID) line extract, dark ground bloom | New / opt-in |
| 449 / 496 Halftone | light-aware dots, hatch, multi-pass holes | Extend stylise |
| 136 Cel | toon bands + depth ink + chiaroscuro | Have + extend ink |
| 526 Blueprint | hidden-line + grid overlay + iso | Extend + preset |
| 475 Hand-inked | variable ink, holds on twos, boil | Extend + timing helper |
| 489 Anime | toon bands, eye specular, soft grade | Have + helper |
| 553 Glitch | channel shift / tear post | Shader preset |
| 271 / 241 Tilt-shift | tilted focus plane DOF | Extend `Dof` |
| 533 ASCII | glyph atlas post | Shader preset |
| 503 Wet street | planar reflection + wet asphalt | Helper + film wet |
| 473 Ink wash | paper, dilute ramp, negative space | stylise + grade |
| 370 Clay | wax SSS, fingerprint noise, on-twos | Shader + timing |

---

## 9. Appendix: mining commands (reproducible)

Cloned to `/agent/repos/cpp-3d-styles` (public). Useful entry points:

```bash
# Recipe card
python3 skills/code-to-video-cpp/scripts/styles.py show 503 --json

# Library layout
ls skills/code-to-video-cpp/library/recipes | wc -l   # 630
ls skills/code-to-video-cpp/library/source | wc -l    # 255 trees

# Shared raster stack
less skills/code-to-video-cpp/library/source/81/film.hpp
```

This research branch adds only this document; no PR by request.

---
name: motion-sdk-look-dev
description: Make a Motion SDK scene look good - material presets and PBR settings, procedural surfaces, light rigs and custom lights, shadows, sky, fog, water and post (bloom, grade, depth of field, tone mapping). Use when a scene looks flat, dark, plastic or off-brief, or when matching a reference look.
---

# Look-Dev

Work from big to small. Each step changes the picture more than the next.

1. **Background and sky** set the mood and the colour of the light.
2. **Light rig** shapes the subject.
3. **Materials** give it substance.
4. **Fog** (`environment.fog`) gives depth.
5. **Post** finishes it: bloom, grade and lens.

Render one still after each step and compare with the brief.

```bash
motion-sdk render scene.json -t 1 -o look.png
```

## Light Rigs

`"lighting": {"rig": "studio_soft"}`. Pick by mood. The default `auto` is `studio_soft` until you add `lights`, then no rig: your own key and rim are not mixed with the rig. Name a rig to add it to your lights on purpose.

| Rig | Mood |
| --- | --- |
| `studio_soft` | Clean product shots |
| `three_point` | Classic key, fill and rim |
| `high_key` | Bright, airy, minimal shadow |
| `golden_hour` | Warm, low sun |
| `dramatic_noir` | Hard contrast, deep shadow |
| `neon_rim` | Dark scene, coloured edges. Pair with neon materials and bloom. |
| `moonlight` | Cool night |

Add up to 8 lights in total, rig included, in `lighting.lights`: `directional`, `point`, `spot` or `ambient`. Give a point or spot light `"parent": "<node>"` and it travels with that node. `lighting.shadows` takes `softness`, `strength`, and `cascades` (2 to 4 for streets and landscapes, so sun shadows stay crisp near and far; 0 picks automatically). A scene with no rig and no lights renders lit materials black (`no_lights`).

Dark floors: plain materials default to `specular` 0.5; for an ink-black floor under a back or rim light use 0.1 to 0.2 so it doesn't sheen grey at grazing angles.

## Materials

Start from a preset: `matte_clay`, `glossy_plastic`, `chrome`, `brushed_metal`, `gold`, `glass`, `frosted_glass`, `ceramic`, `velvet`, `neon`, `holographic`, `toon`, `gravel`, `rock`, `weathered_paint` or `stucco`. Then override `color`, `roughness`, `metalness`, `emissive` and `emissive_intensity`.

- Glowing things: `emissive` with `emissive_intensity` 3 to 6, plus `post.bloom`.
- Soft glow (a lantern, a glowing heart): add `"glow": {"rim": 3, "power": 2.5}` to the emissive material for a rim of its colour toward the silhouette, and `"pulse": {"bpm": 66, "depth": 0.5}` to make it beat (`shape`: `heartbeat`, `beat` or `breathe`; no `bpm` follows `timeline.beats`). Film builds (CLI and export).
- Stylised: `"shading": "flat"` for low-poly, `"toon"` with `"bands": 3`. `"outline": {"color": "#111", "width": 0.04}` works best on convex shapes.
- Dirt and wear: `"surface": {"pattern": "rust", "color": "#8a4a2a", "scale": 0.2}`. Patterns are `noise`, `gravel`, `rock`, `rust` and `stucco`. They need no UVs.
- Flat colour for 2D: `"unlit": true`.
- Human skin (native renders): `"skin": {}` on a lit material scatters light under the surface and adds pores and an oily second highlight. On a head with ARKit blend shapes, bake its `regions`, `shape` and wrinkle maps with `skinMaps` (`@motion-sdk/scene/kits`) for wet lips with creases, a mouth that darkens inside and wrinkles that come with smiles and raised brows. For close-ups: `"cavity": {"from_occlusion": 0.35}` keeps rim light and highlights out of the nostrils, `"back_scatter": 0.4` makes ears glow red against a back light, and `"mouth": {"teeth_scatter": 0.4, "mucosa_roughness": 0.12}` softens teeth and wets the gums. For hands and other close skin, `"micro": {"strength": 0.3}` adds fine pores and skin lines that hold at every angle, `"warm_occlusion": 0.6` keeps creases warm instead of grey, and `"edge_translucency": 0.5` lets light through the thin sides of fingers. See [Skin](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/skin.mdx).
- Eyes and hair (native renders): `"cornea": {"coat_roughness": 0.015, "catchlight_shape": "rect", "light_extent": [0.6, 0.9]}` on an `eye` mirrors a softbox in the eye, `"sclera": {}` warms the white's terminator and `"lid": {"lash": 0.3}` shades under the lashes. On `hair`, `roughness_jitter`, `multiple_scatter` and `root_occlusion` vary strands, fill dense volumes and soften the hairline. See [Eyes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/eyes.mdx) and [Hair](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/hair.mdx).

## Worked Example: Neon Night

From `examples/viral-x-loop.json`: a dark gradient, a neon rim rig, an emissive knot, chrome orbiters, and post with bloom and AgX.

```json
{
  "camera": { "position": [0, 1.2, 7], "target": [0, 0, 0], "fov": 38 },
  "lighting": { "rig": "neon_rim", "rig_intensity": 1.1 },
  "environment": {
    "background": { "radial_gradient": { "inner": "#1a0b2e", "outer": "#05030a" } },
    "reflections": "night"
  },
  "post": { "bloom": 1.2, "vignette": 0.35, "grain": 0.08, "chromatic_aberration": 0.15, "tone_mapping": "agx" },
  "materials": {
    "neon_knot": { "preset": "neon", "color": "#ff2ec4", "emissive": "#ff2ec4", "emissive_intensity": 5 },
    "mirror": { "preset": "chrome" }
  },
  "nodes": {
    "knot": {
      "mesh": { "geometry": { "torus_knot": { "radius": 0.8, "tube": 0.24, "p": 2, "q": 3 } }, "material": "neon_knot" }
    },
    "orbiters": {
      "mesh": {
        "geometry": { "sphere": { "radius": 0.18 } },
        "material": "mirror",
        "instances": { "ring": { "count": 24, "radius": 2.2 } }
      }
    }
  }
}
```

## Outdoors

- Sky: `{"sky": {}}` alone is a golden-hour sky. Set `zenith`, `horizon`, `sun` (`azimuth`, `elevation`), `clouds` and `haze`. `sky.glow` lights the horizon like a distant city.
- Fog: `environment.fog`. Leave its `color` out and it takes the sky's horizon colour, so distance melts into the sky. `"scatter": 1` makes lights glow through it and spots throw beams.
- Water: add `"water": {"waves": 0.35, "scale": 3}` to the material of a floor plane. Give it a dark `color` and `roughness` 0.2 to 0.4.
- Ground: `terrain` with a `flat` area, and `on_terrain` instances to scatter rocks and grass in one draw.
- Film sets (CLI and export): a material `finish` generates the surface, tiled in world metres: `{"finish": {"brick": {}}}`, `stucco`, `stone`, `planks`, `bark` (`repeat` maps it with the mesh's UVs), `asphalt` (`puddles` 0.2 to 0.4 breaks a wet road's reflection), `snow`, `grass`, `water`. `dome: {}` on a set's root closes it off against the void; `contact_shadow: {}` grounds a character or prop; `practical: {"lamp": {}}` paints a lamp's light pool and `practical: {"glow": {}}` lets a glowing prop light its carrier. Rain `wet` soaks surfaces facing the sky and leaves walls dry. Keep `reflections` on a dark `sky` at night: the `night` map tints grazing surfaces magenta and cyan. Give each set one shadow-casting key (a low sun at dawn for long shadows, plus a rim). See [Making Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/film-making.mdx).

## Post

| Want | Set |
| --- | --- |
| Glow | `bloom`, `bloom_threshold`, `bloom_radius` 0.6 to 0.8 for neon |
| Night air | `mist` 0.2 to 0.4 |
| Brighter | `exposure` in stops |
| Colour | `tone_mapping`: `neutral` (default; exact brand colours, true blacks), `aces`, `agx` only for neon and fire, or `none` |
| A grade | `grade`: `contrast`, `saturation`, `temperature`, `shadows` and `highlights` tints |
| Shallow focus | `dof`: `{"focus": "hero", "aperture": 1.8}` with a long lens, fov 15 to 30 |
| Film | `grain`, `vignette`, `chromatic_aberration` |
| An old Three.js look | `"color_management": "legacy"` and `"tone_mapping": "none"` |

In a film, a sequence's `post` and a shot's `post` override these per shot (`exposure`, `grade`, `bloom`, `dof`, `vignette`, `grain`, ...), and transitions blend them. See [Films](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/films.mdx#a-look-per-sequence-and-per-shot).

## Common Fixes

- **Too dark.** Raise `rig_intensity` or `post.exposure`. Check for `no_lights`.
- **Plastic.** Lower `roughness` on metals, add `environment.reflections`, add a rim light.
- **Flat.** Add fog, a darker floor, a vignette, or a key light from the side.
- **Washed out or grey.** Keep `tone_mapping: "neutral"` (AgX lifts blacks and greys bone whites), check that no rig is stacked on your own lights, lower a dark floor's `specular`, then a `grade` with `contrast` 1.1.
- **Splats too dark or off-palette.** `exposure`, `saturation` and `tint` on the `splats` node; they also fade into `environment.fog` like meshes.
- **Emissive map shows nothing.** Set `emissive` too (`emissive_map_dark`).

## VR Panoramas

Turn 360° equirectangular photos with depth into immersive VR with true stereo and parallax. Panoramas are unlit (`"unlit": true`) since they're pre-lit photos. Place the camera at the capture height (typically 1.6m standing) inside a 10m radius sphere.

```json
{
  "camera": { "position": [0, 1.6, 0], "target": [0, 1.6, -1], "fov": 75 },
  "textures": {
    "pano_texture": { "src": "/panorama.jpg", "size": 4096 }
  },
  "materials": {
    "pano": { "map": { "texture": "pano_texture" }, "unlit": true, "roughness": 0.9, "double_sided": true }
  },
  "nodes": {
    "sphere": {
      "mesh": {
        "geometry": { "sphere": { "radius": 10, "segments": 64 } },
        "material": "pano"
      }
    }
  }
}
```

**Assets**: 8K (7680×3840) or 4K (4096×2048) equirect JPG for color, matching PNG depth map (white=far, black=near). Estimate depth with Depth Anything V2 (Apache-2.0) or manual painting. See [VR Panoramas guide](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/vr-panoramas.mdx).

## Docs

- [Materials](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/materials.mdx), [Skin](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/skin.mdx), [Textures](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/textures.mdx), [Lighting](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/lighting.mdx)
- [Sky](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/sky.mdx), [Fog](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/fog.mdx), [Water](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/water.mdx), [Terrain](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/terrain.mdx), [Scatter](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/scatter.mdx)
- [Post Effects](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/post.mdx)
- [VR Panoramas](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/vr-panoramas.mdx)
- Examples: `examples/city-block.json` (sky, lighting, shadows, shading), `examples/viral-x-loop.json` (neon rim rig, bloom), `examples/vr-panoramas.json` (360° panorama viewer)

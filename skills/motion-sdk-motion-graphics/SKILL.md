---
name: motion-sdk-motion-graphics
description: Make flat 2D-style motion graphics with Motion SDK - title cards, launch promos, kinetic type, UI and slide animation using an orthographic camera, unlit cards, gradients, text entrances, springs and hard cuts. Use when the brief is a promo, title sequence, explainer, slide animation or anything that should look flat rather than 3D.
---

# 2D Motion Graphics

Motion SDK renders 2D as flat 3D: an orthographic camera looking down -z at unlit cards and text. What's on `main` today is below. `examples/benchmarks/split-launch.json` uses every 2D feature, and `examples/benchmarks/gen/gen_split_launch.py` generates it. In the browser, shapes, brush strokes, layers, dynamic text, text strokes, clips, transitions, gradients and paper/watercolour patterns come with the authoring bundle, which is picked automatically.

## Setup

- `"camera": {"projection": "orthographic", "ortho_height": 10, "position": [0, 0, 10]}`. The frame is 10 units tall and x/y are screen units.
- `"unlit": true` on a material gives flat colour with no shading.
- Cards are `plane` or `rounded_box` meshes. A plane faces +z, so it faces this camera with no rotation.
- Layer with `"layer": n` on a node instead of z. Each layer sits 0.01 units nearer the camera, and children inherit it. Higher layers draw on top, and that includes see-through shapes and text. Plain z still works, but keep z layers 0.05 or more apart.
- Backgrounds: `linear_gradient`, `radial_gradient` or `solid`.
- Text: `font` (`display_black` for hooks, `inter`, `inter_bold`, `space_grotesk`, `jetbrains_mono`, `playfair_display`), `size` (cap height), `max_width`, `align`, `letter_spacing` (em) and `animate_in` (`typewriter`, `fade_up`, `pop_in`, `blur_in`, `split_flip`) with `stagger` and `start`. `depth` (world units, e.g. 0.2 for a 1-unit title) extrudes solid letters that take the material's lighting, cast shadows and keep `animate_in` (each letter pops, fades or flips over in 3D; dynamic text stays flat), plus 3D entrances `flip_in`, `drop_in`, `spin_in` and `tumble_in` made for it; the web loader fetches the authoring bundle for it.
- Captions: `"stroke": {"color": "#170b08", "width": 0.07}` on flat text draws a dark outline behind the letters. Use about 0.05 to 0.15 of `size`.
- Dynamic text: `"text": {"content": "$347", "dynamic": {...}}` changes the string over time. Times are in scene seconds.
  - `counter`: `{"from": 0, "to": 347, "start": 1.9, "duration": 0.4, "prefix": "$", "decimals": 0, "separator": ","}`.
  - `scramble`: `{"start": 1.1, "duration": 0.3, "charset": "abc#%"}` flickers random characters that settle left to right. `"glitch": 0.6` keeps that share flickering forever, for tickers. `rate` sets flicker changes per second.
  - `swap`: `{"words": ["skip the math", "skip the hassle"], "start": 4, "every": 0.7}` cycles whole strings. `"loop": true` starts over, and `animate_in` replays on each word.
  - Make `content` the longest form, because the layout is sized from it.
- Masks: `"clip": {"rect": [6, 3], "radius": 0.2, "offset": [0, 0]}` on a node hides everything outside that rounded rectangle, for the node and all its descendants, including meshes and text. It moves, rotates and scales with the node. Use it for photo cards, sliding strips, reveal windows and progress bars. The nearest clipping ancestor wins.
- Pop with springs: `"easing": "spring_bouncy"` on scale keys.
- Cut between cards with `shots`. A shot's `"transition"` covers the cut into it, centred on the cut and drawn over everything:
  - `{"flash": {"color": "#fff", "duration": 0.25}}`
  - `{"fade": {"color": "#000", "duration": 0.5}}` (through a colour)
  - `{"wipe": {"color": "#1a8cff", "duration": 0.4, "angle": 90}}`, a solid panel that sweeps across by the cut and then sweeps on to reveal the next shot (0 is left to right, 90 top to bottom)
  - `{"whip": {"duration": 0.3, "angle": 0, "distance": 1.5}}`, a whip pan: the camera swings out fast (0 pans right, 90 down), cuts mid-swing and swings into the next shot. Exports streak it with 32-subframe motion blur.
  - A shot's `"motion_blur": {"samples": 12, "shutter": 0.5}` blurs exported frames in that shot only (it overrides the export's).
  - With `"camera": {}`, shots just mark beats. Toggle each beat's group with an `opacity` track.
- Vector shapes: `"geometry": {"shape": {...}}` takes exactly one of these. They lie flat facing +z, and UVs span the bounding box, so gradient maps fit them.
  - `rect: [w, h]`, with `radius` for rounded corners
  - `circle: r`
  - `ellipse: [w, h]`
  - `polygon: [[x, y], ...]` (any simple polygon, with optional `radius`)
  - `bezier: [p0, c0, c1, p1, ...]`, a cubic chain
  - `line: [[x, y], ...]`, an open polyline that's always stroked. `smooth: true` curves a `line` or `polygon` through its points.
  - `stroke: 0.06` draws only the outline. `closed` closes an open Bézier stroke, and `trim: [0, 0.4]` draws only that fraction of a stroke's length. Animate it with `trim_start` / `trim_end` tracks (0 to 1): `trim_end` 0 → 1 draws the stroke on.
  - For fill plus outline, use two nodes, with the outline one layer up.
  - Brush ink: `taper: [0.2, 0.4]` points the ends, `pressure: [0.6, 1.3, 0.8]` swells the width along the length, and `wobble: 0.3` (with `seed`) wavers it. Brush strokes run U along their length.
  - Morphs: `morph: [[[x, y], ...], ...]` lists extra outlines with the same point count as the `polygon`/`line`/`bezier`. Animate the node's `morph` property (0 = own points, 1 = first outline, fractions blend) for mouths, blinks and brows.
- Paper and paint: texture `src` `paper(0.3)` (grain), `watercolor(0.4)` (blotchy washes) or `bristle(0.6)` (streaks and dry-brush gaps on brush strokes). They're near-white and multiply the node colour, so one white unlit material per pattern tints to any colour.
- 2D bone rigs: chain empty bone nodes (`shoulder` > `elbow` > `wrist`), give each limb shape `"skin": {"bones": ["shoulder", "elbow", "wrist"]}`, and keyframe the bones' `rotation` [0, 0, deg]. Strokes and lines bend smoothly, but long filled polygons crease, so draw limbs as wide strokes. Parent hands and props to a bone. In a prefab, bone names that match its own nodes bend each copy's bones (`left.elbow`, `right.elbow`). For walks, use smooth looping rotation tracks on hip, knee and ankle.
- Bending image layers: give a cut-out PNG's `rect` a `"grid": [12, 2]` (cells along the bend) plus `skin`, and it curves instead of only turning on its pivot. `"alpha": 0.1` trims the grid to the art's outline. `vertices` + flat `triangles` (3 indices each) give a hand-made mesh. Grid vertices are numbered row by row from the top left. `skin.blend` (world units) widens the weight blend across joints, and `skin.weights` `[[vertex, bone]]` pins vertices (a fractional bone blends to the next). Deform poses: on an image mesh, `morph` entries are `[dx, dy]` offsets per vertex (in order; shorter lists leave the rest still), blended by the node's `morph` track before skinning (cloth flex, sleeve billow).
- SVG drawings: `{"svg": {"src": "<svg viewBox=...>...</svg>", "width": 8}}` draws your own vector art (paths, shapes, gradients, strokes). Every element `id` becomes a node `<node>#<id>` for tracks. `bones` give parts a `pivot`/`parent`. Add `joints` (elbow, wrist in viewBox units) and a `base` inside the torso, then a `bend` track (degrees) curls the limb with the sleeve staying attached. `morph` blends a part into shapes kept in `<defs>`. Plays in the browser too: `createPlayer` picks the authoring bundle (or the WebGL2 fallback) for it.
- Gradient fills: a texture whose `src` is CSS, like `linear-gradient(135deg, #ff6a3d, #4a3f9a)` or `radial-gradient(at 50% 40%, #fff, #0a84ff)`, mapped on an unlit white material. Angles are CSS (0deg up, 90deg right). Stops are hex with an optional `%`.

## Worked Example: A Title Card

```json
{
  "canvas": { "width": 1080, "height": 1080, "fps": 30 },
  "camera": { "projection": "orthographic", "ortho_height": 10, "position": [0, 0, 10] },
  "environment": {
    "background": { "linear_gradient": { "from": "#2b6cff", "to": "#0a1a4a", "angle": 30 } }
  },
  "textures": { "sheen": { "src": "linear-gradient(180deg, #ffffff, #dfe8ff)" } },
  "materials": {
    "card": { "color": "#ffffff", "unlit": true, "map": { "texture": "sheen" } },
    "ink": { "color": "#0a1a4a", "unlit": true }
  },
  "nodes": {
    "card": {
      "mesh": { "geometry": { "rounded_box": { "size": [7, 4, 0.1], "radius": 0.05 } }, "material": "card" }
    },
    "title": {
      "transform": { "position": [0, 0.4, 0.2] },
      "text": {
        "content": "Split it.",
        "font": "display_black",
        "size": 0.9,
        "material": "ink",
        "animate_in": { "preset": "pop_in", "stagger": 0.05 }
      }
    },
    "sub": {
      "transform": { "position": [0, -0.9, 0.2] },
      "text": { "content": "Bills, sorted in one tap", "font": "inter", "size": 0.3, "material": "ink", "animate_in": { "preset": "fade_up", "start": 0.4 } }
    }
  },
  "timeline": {
    "duration": 3,
    "loop": "once",
    "tracks": {
      "card_pop": {
        "target": "card",
        "property": "scale",
        "keyframes": [
          { "t": 0, "value": [0.6, 0.6, 1], "easing": "spring_bouncy" },
          { "t": 0.8, "value": [1, 1, 1] }
        ]
      }
    }
  },
  "exports": { "x": { "preset": "x_1x1", "seamless_loop": false } }
}
```

## Taste

Flat 2D shows weak direction fastest. Load `motion-sdk-direction` for the full rules. The short version:

- **No centred title on a gradient.** Put the type on a third, let it break the frame edge, or stamp it over the action.
- **Type is big.** Hooks at ≥ 8% of frame height (with `ortho_height: 10`, `size` ≥ 0.8), taglines at ≥ 4% (`size` ≥ 0.4). A 0.2 tagline is invisible in a feed.
- **Not everything fades up.** Choose one entrance per film, and make the hero line a stamp (scale 1.4 → 1 over 3 frames with `ease_out_expo`) or a hard cut.
- **One hero move per card,** with secondary motion lagging behind it by 2–6 frames.
- **Every second changes.** End holds breathe (a small scale or drift). Check with `node scripts/contact-sheet.mjs scene.json --every 1`.
- **The logo shows early and holds last.**

## Rules

- Timelines loop by default. Set `"loop": "once"` for a one-shot card, and `"seamless_loop": false` on X presets, which assume a loop.
- Text entrances play once. In a seamless loop, keep text on screen from frame 0, or the loop pops (`loop_seam`).
- Use one material per colour and `node.color` for variations.
- `examples/slide-hero.json` is a full slide animation.

## Docs

- [2D Motion Graphics](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/motion-graphics.mdx), [Text](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/text.mdx), [Camera](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/camera.mdx), [Shots](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/shots.mdx)

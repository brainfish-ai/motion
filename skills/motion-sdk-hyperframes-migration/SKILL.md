---
name: motion-sdk-hyperframes-migration
description: Convert HyperFrames to Motion SDK, or add real 3D to a HyperFrames video. Maps HTML compositions, data-composition-id, data-start, data-duration, data-track-index, class="clip", GSAP timelines (from, to, fromTo, stagger, eases), window.__timelines, z-index, audio and the hyperframes CLI (preview, check, render) onto a typed, deterministic 3D scene that keeps Flexbox and Grid layouts through the html node and renders to MP4, GIF and PNG headless or plays live on WebGPU and WebGL2. Use when someone wants a HyperFrames alternative for 3D, to port or convert a HyperFrames composition or GSAP animation, or to render Motion SDK clips into a HyperFrames project as video layers.
---

# HyperFrames to Motion SDK

A HyperFrames composition is an HTML page. Elements with `class="clip"` and `data-start`/`data-duration` appear over a time window, and a paused GSAP timeline registered on `window.__timelines` is seeked frame by frame in headless Chrome. A Motion SDK scene is a typed 3D document with its own GPU renderer. Porting means turning each clip into a node, each tween into keyframes in seconds, and the CSS layout into world positions. Flexbox and Grid layouts can come across almost as-is through the `html` node.

Both tools are deterministic and both are built for agents, so the question is mostly about what the video is made of.

## Stay, switch or combine

**Stay on HyperFrames when the video is mostly web content:**
- Footage: cutting, trimming, layering `<video>` clips, presenters or avatars, J/L cuts, media treatment. **Motion SDK has no video layers or video textures.**
- Arbitrary CSS: filters, shadows, blend modes, masks beyond a rectangle, `@font-face` web fonts, CSS animations.
- Libraries that need a DOM or a canvas you control: Lottie, Anime.js, WAAPI, chart libraries, maps, captured websites.
- The HyperFrames registry blocks, shader transitions, Studio editing and cloud or Lambda rendering.

**Switch to Motion SDK when the video is mostly 3D, or must also run live:**
- Product shots, logos and extruded type with real lights, PBR materials, shadows, depth of field and bloom.
- Physics, Gaussian splats, terrain, sky, water, particles and instancing as declared data, with no three.js code to write.
- The same file renders headless to MP4 **and** plays in a web page with hover, click and scroll states (`state_machines`).
- Validation returns JSON Patch fixes, and `motion-sdk verify` checks the motion on the evaluated timeline without a GPU.

**Combine them** when a HyperFrames video needs a 3D shot: render it with Motion SDK and place the MP4 as a `<video class="clip">` (see [Use alongside HyperFrames](#use-alongside-hyperframes)).

What Motion SDK does not have, plainly: no DOM, no JavaScript at render time, no GSAP, no arbitrary CSS, no custom shaders, no video file layers, no Lottie, no web fonts (text uses the bundled `inter`, `inter_bold`, `space_grotesk`, `jetbrains_mono`, `playfair_display` and `display_black`; the `html` node maps `font-family` to the closest one), and no cloud render farm. The `html` node supports layout (`display: flex | grid | block`, gap, padding, margin, sizes, absolute positioning) and these looks: `background` (solid or a gradient), `border`, `border-radius`, `color`, `font-size`, `font-weight`, `font-family`, `text-align`, `letter-spacing`, `opacity`. Anything else, including `box-shadow`, `filter`, `<img>` and `<video>`, is ignored.

## Mapping

| HyperFrames | Motion SDK |
| --- | --- |
| Root `data-composition-id`, `data-width`, `data-height` | `canvas: { width, height, fps }` (HyperFrames' default is 1920x1080 at 30 fps). |
| Root `data-duration` | `timeline.duration`. |
| `class="clip"` with `data-start`, `data-duration` | A node whose `opacity` is 0 outside `[start, start + duration)`. Use a hard cut: keys at `start` (0) and `start + 0.001` (1), and the same pattern at the end. |
| `data-track-index` | Not needed: it is a Studio lane. |
| `z-index` | `layer` (each layer sits 0.01 units nearer the camera), or real depth (`position[2]`). |
| `overflow: hidden` on a box | The node's `clip` rectangle (a 2D mask). |
| Sub-compositions in `compositions/`, `data-var-*` variables | Prefabs (`prefabs` + `use` + `params`) or a TypeScript function per scene. |
| `gsap.timeline({ paused: true })` and `window.__timelines[id] = tl` | Nothing to register: `timeline.tracks` is the timeline and is always seekable (`--t`, `player.seek`). |
| `tl.to(el, { x, y, duration, ease }, at)` | A `position` track: a key at `at` with the current value and the ease, then a key at `at + duration` with the target. |
| `tl.from(el, { opacity: 0, y: 40 }, at)` | Keys from the given values to the rest pose: `opacity` 0 to 1, `position` `y - 0.4` to `y`. |
| `tl.fromTo(el, a, b, at)` | Two keys, a then b. |
| Position parameter `"<"`, `"+=0.2"`, labels | Work out absolute seconds in TypeScript. |
| `stagger: 0.15` | Offset each element's keys by `i * 0.15`. For letters or words, use text `animate_in: { preset, start, stagger }`. |
| `x`, `y` (px), `scale`, `rotation` (deg), `opacity` / `autoAlpha` | `position` (px / 100 with an `ortho_height = height / 100` camera, **y flipped**), `scale`, `rotation: [0, 0, -deg]`, `opacity` (inherited by children). |
| `color`, `backgroundColor` tweens | A `color` track on a mesh or text node. |
| Number tweens on text (`innerText` counters) | Text `dynamic: { counter: { from, to, start, duration, decimals } }`. |
| `ease: "none"` | `linear` |
| `power1` / `power2` / `power3` (`.in`, `.out`, `.inOut`) | `ease_*_quad` / `ease_*_cubic` / `ease_*_quart`. GSAP's default ease is `power1.out`, which is `ease_out_quad`. |
| `power4`, `circ` | No direct curve: `{ "cubic_bezier": [0.22, 1, 0.36, 1] }` (quint out), `{ "cubic_bezier": [0, 0.55, 0.45, 1] }` (circ out). |
| `sine`, `expo`, `back` (`back.out(1.7)`) | `ease_*_sine`, `ease_*_expo`, `ease_*_back`. |
| `elastic.out`, `bounce.out` | `ease_out_elastic`, `ease_out_bounce` (there are no in or in-out versions), or a track `spring`. |
| `repeat`, `yoyo` (finite) | Repeat the keys, or use `timeline.loop: "loop"` and `curve: "smooth"` for loops. |
| Flexbox or Grid markup | An `html` node with the same markup and CSS. Each box becomes a 3D panel and each run of text becomes a `text` node. Elements with an `id` become `<node>#<id>` children, keyed **relative to their laid-out spot**. |
| Three.js inside a composition | The scene itself; see `motion-sdk-threejs-migration`. |
| `<img src="assets/logo.png">` | `textures` + a `plane` with `map`, or an `svg` node for vector logos. |
| `<audio data-start data-duration data-volume>` | `audio: [{ "src": "assets/music.wav", "start": 0, "duration": 6, "volume": 0.5 }]`, WAV files only. |
| `<video class="clip">` | **Not supported.** Keep the footage in HyperFrames. |
| Captions | `exports.<name>.captions: [{ start, end, text }]` (burned in). |
| `npx hyperframes preview` | Render stills at key times, or play the scene with `createPlayer` from `@motion-sdk/core`. |
| `npx hyperframes check` / `lint` | `motion-sdk validate scene.json --final` (errors come with a JSON Patch fix) and `motion-sdk verify`. |
| `npx hyperframes render` | `motion-sdk render scene.json --export video`; a single frame is `--t 4 -o still.png`. |

## Worked port: a stats card row

A typical HyperFrames composition: a title rises in, then three cards rise in one after another with a back ease.

```html
<div id="stage" data-composition-id="stats" data-start="0" data-duration="6" data-width="1920" data-height="1080">
  <style>
    #stage { background: #05060e; font-family: Inter, sans-serif; }
    #title { position: absolute; top: 160px; width: 100%; text-align: center; color: #fff; font-size: 96px; }
    .row { position: absolute; top: 420px; width: 100%; display: flex; gap: 40px; justify-content: center; }
    .card { display: flex; flex-direction: column; gap: 12px; width: 380px; padding: 36px 40px; border-radius: 28px; background: #141a33; border: 2px solid #2a335c; }
    .big { font-size: 96px; font-weight: 800; color: #b6f23a; }
    .label { font-size: 30px; color: #9aa3c7; }
  </style>
  <h1 id="title" class="clip" data-start="0" data-duration="6" data-track-index="1">Q3 in numbers</h1>
  <div class="row clip" data-start="0" data-duration="6" data-track-index="2">
    <div class="card"><div class="big">4.2x</div><div class="label">faster renders</div></div>
    <div class="card"><div class="big">20</div><div class="label">agent skills</div></div>
    <div class="card"><div class="big">0</div><div class="label">flaky frames</div></div>
  </div>
  <script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.from("#title", { opacity: 0, y: 40, duration: 0.8, ease: "power2.out" }, 0.5);
    tl.from(".card", { opacity: 0, y: 60, duration: 0.6, ease: "back.out(1.7)", stagger: 0.15 }, 1.2);
    window.__timelines = window.__timelines || {};
    window.__timelines.stats = tl;
  </script>
</div>
```

The Motion SDK scene keeps the card row's markup and CSS in an `html` node, gives each card an `id` so it can be animated, and turns the two GSAP calls into keys. `power2.out` is `ease_out_cubic`, and the stagger becomes start times 1.2, 1.35 and 1.5:

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "projection": "orthographic", "ortho_height": 10.8, "position": [0, 0, 10], "target": [0, 0, 0] },
  "environment": { "background": { "solid": "#05060e" } },
  "lighting": { "rig": "studio_soft" },
  "materials": { "white": { "color": "#ffffff", "unlit": true } },
  "nodes": {
    "title": { "transform": { "position": [0, 3, 0] }, "text": { "content": "Q3 in numbers", "font": "inter_bold", "size": 0.7, "align": "center", "material": "white" } },
    "ui": { "transform": { "position": [0, -0.6, 0] }, "html": { "src": "<style>.row{display:flex;gap:40px;justify-content:center}.card{display:flex;flex-direction:column;gap:12px;width:380px;padding:36px 40px;border-radius:28px;background:#141a33;border:2px solid #2a335c}.big{font-size:96px;font-weight:800;color:#b6f23a}.label{font-size:30px;color:#9aa3c7}</style><div class='row'><div class='card' id='c1'><div class='big'>4.2x</div><div class='label'>faster renders</div></div><div class='card' id='c2'><div class='big'>20</div><div class='label'>agent skills</div></div><div class='card' id='c3'><div class='big'>0</div><div class='label'>flaky frames</div></div></div>", "viewport": [1400, 0], "width": 14, "depth": 0.12 } }
  },
  "timeline": {
    "duration": 6,
    "loop": "once",
    "tracks": {
      "title_fade": { "target": "title", "property": "opacity", "keyframes": [ { "t": 0, "value": 0 }, { "t": 0.5, "value": 0 }, { "t": 1.3, "value": 1 } ] },
      "title_rise": { "target": "title", "property": "position", "keyframes": [ { "t": 0.5, "value": [0, 2.6, 0], "easing": "ease_out_cubic" }, { "t": 1.3, "value": [0, 3, 0] } ] },
      "c1_fade": { "target": "ui#c1", "property": "opacity", "keyframes": [ { "t": 0, "value": 0 }, { "t": 1.2, "value": 0 }, { "t": 1.8, "value": 1 } ] },
      "c1_rise": { "target": "ui#c1", "property": "position", "keyframes": [ { "t": 1.2, "value": [0, -0.6, 0], "easing": "ease_out_back" }, { "t": 1.8, "value": [0, 0, 0] } ] },
      "c2_fade": { "target": "ui#c2", "property": "opacity", "keyframes": [ { "t": 0, "value": 0 }, { "t": 1.35, "value": 0 }, { "t": 1.95, "value": 1 } ] },
      "c2_rise": { "target": "ui#c2", "property": "position", "keyframes": [ { "t": 1.35, "value": [0, -0.6, 0], "easing": "ease_out_back" }, { "t": 1.95, "value": [0, 0, 0] } ] },
      "c3_fade": { "target": "ui#c3", "property": "opacity", "keyframes": [ { "t": 0, "value": 0 }, { "t": 1.5, "value": 0 }, { "t": 2.1, "value": 1 } ] },
      "c3_rise": { "target": "ui#c3", "property": "position", "keyframes": [ { "t": 1.5, "value": [0, -0.6, 0], "easing": "ease_out_back" }, { "t": 2.1, "value": [0, 0, 0] } ] }
    }
  },
  "exports": { "video": { "preset": "x_16x9", "seamless_loop": false }, "poster": { "preset": "slide_still" } }
}
```

What changed and why:
- The title is a plain `text` node: one line doesn't need the layout engine. `top: 160px` became about `y = 3`: (540 px − 160 px − about half the line height) / 100.
- `y: 40` / `y: 60` became `-0.4` / `-0.6`: 100 px per unit, and world y points up.
- The `ui#c1..c3` keys are offsets from where Flexbox placed each card, so `[0, 0, 0]` is the rest pose.
- `opacity` on a card fades its text too, because children inherit opacity.
- The always-visible clips need no visibility keys. A clip that starts later would get an opacity cut at its `data-start`.

As TypeScript, a small `from()` helper reads like the GSAP call it replaces:

```ts
import { defineScene, key, text, track, type Easing, type Track, type Vec3 } from "@motion-sdk/scene";

const PX = 0.01; // 1 world unit = 100 px with ortho_height 10.8 on a 1080 px canvas

// gsap.from(targets, { opacity: 0, y, duration, ease, stagger }, at)
function from(ids: string[], o: { y: number; duration: number; ease: Easing; stagger?: number; rest?: Vec3 }, at: number) {
  const tracks: Record<string, Track> = {};
  ids.forEach((id, i) => {
    const t0 = at + i * (o.stagger ?? 0);
    const t1 = t0 + o.duration;
    const [x, y, z] = o.rest ?? [0, 0, 0];
    const name = id.replace("#", "_");
    tracks[`${name}_fade`] = track(id, "opacity", [key(0, 0), key(t0, 0), key(t1, 1)]);
    tracks[`${name}_rise`] = track(id, "position", [key(t0, [x, y - o.y * PX, z], o.ease), key(t1, [x, y, z])]);
  });
  return tracks;
}

const cards = `<style>
.row{display:flex;gap:40px;justify-content:center}
.card{display:flex;flex-direction:column;gap:12px;width:380px;padding:36px 40px;border-radius:28px;background:#141a33;border:2px solid #2a335c}
.big{font-size:96px;font-weight:800;color:#b6f23a}
.label{font-size:30px;color:#9aa3c7}
</style>
<div class='row'>
<div class='card' id='c1'><div class='big'>4.2x</div><div class='label'>faster renders</div></div>
<div class='card' id='c2'><div class='big'>20</div><div class='label'>agent skills</div></div>
<div class='card' id='c3'><div class='big'>0</div><div class='label'>flaky frames</div></div>
</div>`;

export default defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10.8, position: [0, 0, 10], target: [0, 0, 0] },
  environment: { background: { solid: "#05060e" } },
  lighting: { rig: "studio_soft" },
  materials: { white: { color: "#ffffff", unlit: true } },
  nodes: {
    title: { transform: { position: [0, 3, 0] }, text: text("Q3 in numbers", { font: "inter_bold", size: 0.7, align: "center", material: "white" }) },
    ui: { transform: { position: [0, -0.6, 0] }, html: { src: cards, viewport: [1400, 0], width: 14, depth: 0.12 } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      ...from(["title"], { y: 40, duration: 0.8, ease: "ease_out_cubic", rest: [0, 3, 0] }, 0.5), // power2.out
      ...from(["ui#c1", "ui#c2", "ui#c3"], { y: 60, duration: 0.6, ease: "ease_out_back", stagger: 0.15 }, 1.2), // back.out(1.7)
    },
  },
  exports: { video: { preset: "x_16x9", seamless_loop: false }, poster: { preset: "slide_still" } },
});
```

Render and compare against `npx hyperframes render` frames at the same times:

```bash
motion-sdk validate stats.json --final
motion-sdk render stats.json --t 1.4 -o t1_4.png   # mid-stagger
motion-sdk render stats.json --t 4 -o t4.png       # settled
motion-sdk render stats.json --export video
```

### Then go 3D

The cards are already 3D slabs. Give them depth, switch to a perspective camera framed the same way and look at them from a low angle:

```jsonc
"camera": { "position": [-4, -2.5, 19], "target": [0, 0.2, 0], "fov": 30 },
"ui": { "transform": { "position": [0, -0.6, 0] }, "html": { "src": "...", "viewport": [1400, 0], "width": 14, "depth": 0.35 } },
"title": { "text": { "content": "Q3 in numbers", "font": "inter_bold", "size": 0.7, "align": "center", "depth": 0.15, "material": "white" } },
"white": { "color": "#f4f6ff", "roughness": 0.4 }
```

Per element, `data-depth`, `data-z`, `data-material="preset:frosted_glass"` and `data-emissive` in the markup control thickness, lift, material and glow. Swap the counters for `text.dynamic.counter` to make the numbers count up.

## Use alongside HyperFrames

Keep HyperFrames for the edit, the footage and the captions. Render the 3D shot with Motion SDK at the composition's fps and size, and place it like any other clip:

```bash
motion-sdk render hero.json --export video -o assets/hero-3d.mp4
motion-sdk render hero.json --t 2.5 -o assets/hero-3d.png        # still
# Transparent frames: set "environment": { "background": "transparent" }, then
motion-sdk render hero.json --format png-sequence --fps 30 -o assets/hero-3d   # frame_00000.png ...
```

```html
<video id="hero3d" class="clip" data-start="2" data-duration="4" data-track-index="3"
       src="assets/hero-3d.mp4" muted playsinline></video>
<img class="clip" data-start="6" data-duration="2" data-track-index="3" src="assets/hero-3d.png">
```

An MP4 has no alpha. For a 3D layer over footage, use the transparent PNG sequence through whatever image-sequence approach your HyperFrames version supports, or design the 3D shot full frame. Motion SDK renders are deterministic, so re-rendering after a scene edit never changes the timing of the edit.

## Checklist

1. List the composition's size, duration, every clip window and every tween with its position, duration, ease and stagger.
2. Flag what needs a browser: footage, CSS effects, web fonts, Lottie, registry blocks. Keep those in HyperFrames and plan a [combined](#use-alongside-hyperframes) render.
3. Port the layout: keep Flexbox and Grid in an `html` node, put single lines in `text` nodes, and use the 100 px orthographic camera.
4. Convert the tweens to keys, then run `motion-sdk validate --final` and render stills at the same times as HyperFrames frames.
5. Add depth, lights and materials last (`motion-sdk-product-showcase`, `motion-sdk-motion-graphics`).

HyperFrames is an open-source project by HeyGen and is not affiliated with Motion SDK. This guide only maps concepts between the tools. Motion SDK is MIT OR Apache-2.0.

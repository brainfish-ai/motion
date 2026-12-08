---
name: motion-sdk-slides
description: Make animated 3D and 2D presentation slides with Motion SDK - keynote-style title slides, product reveal slides, stat and chart slides, a whole deck as one scene with a camera that flies between slides, wipe, flash and whip-pan transitions, and exports as 16:9 or 4:3 MP4 slide videos and PNG poster stills for Keynote, PowerPoint and Google Slides, or a live WebGPU deck in the browser. Use when asked for slides, a pitch deck, presentation animation, keynote slide, animated title slide, slide background video or a 3D deck.
---

# Slides and Decks

Slide software animates 2D boxes. Motion SDK gives a slide a real 3D object, a camera move and kinetic type, and exports it as a slide-sized video that drops into Keynote, PowerPoint or Google Slides, or plays live in a browser deck. Every render is identical, so the slide you rehearse is the slide on stage.

## Pick the format

| Need | Build | Export |
| --- | --- | --- |
| One animated slide in an existing deck | one scene per slide, `"loop": "once"` | `slide_16x9` (1920x1080 MP4) or `slide_4x3` (1440x1080) |
| Poster frame / thumbnail / PDF handout | same scene | `slide_still` (PNG), or `motion-sdk render scene.json --t 3.9 -o slide.png` |
| A whole deck that flies between slides | one scene, one `shots` entry per slide, slides placed apart in 3D | `slide_16x9` MP4, or play live and `seek` per slide |
| Looping background behind your own text | a seamless loop (`"loop": "loop"`), no text | `slide_16x9` (seamless by default; set `"seamless_loop": false` on one-shot slides) |

## Slide types

- **Title / product reveal (3D):** perspective camera with a long lens, a product on the right third, headline on the left with `animate_in`, `dolly_in` move. Reference: [`examples/slide-hero.json`](https://github.com/brainfish-ai/motion/blob/main/examples/slide-hero.json) (and its TypeScript twin `examples/ts/slide-hero.ts`).
- **Stat slide (2D):** orthographic camera (`"projection": "orthographic", "ortho_height": 10`), `unlit` materials, a huge `display_black` number with `dynamic.counter`, one supporting line. Reference: [`stat-slide.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/stat-slide.ts).
- **Chart slide:** bars, races and KPI cards from the `motion-sdk-data-viz` skill.
- **Diagram / process slide:** boxes and connectors revealed in order. Reference: [`pipeline-explainer.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/pipeline-explainer.ts).
- **UI card slide:** write the card in HTML and CSS (`"html": {"src": "<div ...>", "width": 4}` on a node); Flexbox/Grid boxes become 3D panels and text nodes, and elements with an `id` become animatable children `card#cta`. Reference: [`examples/ts/html-card.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/html-card.ts).

## Worked example: a two-slide deck with a wipe

Slides sit 20 units apart. Each shot frames one, and the cut into slide 2 is a wipe. Text entrances start at the shot's start time.

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "lighting": { "rig": "studio_soft" },
  "environment": { "background": { "linear_gradient": { "from": "#101936", "to": "#05060e", "angle": 135 } } },
  "post": { "tone_mapping": "neutral", "bloom": 0.3, "vignette": 0.2 },
  "materials": {
    "white": { "color": "#ffffff", "unlit": true },
    "dim": { "color": "#8b95b8", "unlit": true },
    "lime": { "color": "#b6f23a", "unlit": true }
  },
  "nodes": {
    "title": { "transform": { "position": [-3.8, 0.5, 0] }, "text": { "content": "Motion for agents", "font": "display_black", "size": 0.42, "align": "left", "max_width": 6, "material": "white", "animate_in": { "preset": "fade_up", "start": 0.3, "stagger": 0.03 } } },
    "tag": { "transform": { "position": [-3.8, -0.3, 0] }, "text": { "content": "Typed 3D scenes, rendered the same every time", "font": "inter", "size": 0.2, "align": "left", "max_width": 5.5, "material": "dim", "animate_in": { "preset": "fade_up", "start": 0.6 } } },
    "hero": { "transform": { "position": [3.2, 0.2, 0] }, "mesh": { "geometry": { "torus_knot": { "radius": 0.75, "tube": 0.25 } }, "material": "preset:chrome" } },
    "stat": { "transform": { "position": [16.4, 0.6, 0] }, "text": { "content": "4.2x", "font": "display_black", "size": 2.2, "align": "left", "material": "lime", "dynamic": { "counter": { "from": 0, "to": 4.2, "start": 4.2, "duration": 1.4, "decimals": 1, "suffix": "x" } } } },
    "statline": { "transform": { "position": [16.4, -1.2, 0] }, "text": { "content": "faster first render", "font": "inter_bold", "size": 0.3, "align": "left", "material": "white", "animate_in": { "preset": "fade_up", "start": 4.4 } } }
  },
  "shots": [
    { "name": "title", "duration": 4, "camera": { "position": [0, 0.3, 9], "target": [0, 0.2, 0], "fov": 34 }, "to": { "position": [0, 0.3, 8.2], "target": [0, 0.2, 0] }, "easing": "ease_out_cubic" },
    { "name": "stat", "duration": 4, "camera": { "position": [20, 0.3, 9], "target": [20, 0.2, 0], "fov": 34 }, "transition": { "wipe": { "color": "#b6f23a", "duration": 0.4, "angle": 0 } } }
  ],
  "timeline": {
    "duration": 8,
    "loop": "once",
    "tracks": {
      "spin": { "target": "hero", "property": "rotation", "keyframes": [
        { "t": 0, "value": [0, 0, 0], "easing": "ease_out_cubic" },
        { "t": 4, "value": [20, 200, 0] }
      ] }
    }
  },
  "exports": { "deck": { "preset": "slide_16x9", "seamless_loop": false }, "poster": { "preset": "slide_still" } }
}
```

Anything on a later slide is timed in scene seconds: the stat's counter `start` and the line's `animate_in.start` sit just after that slide's cut at 4 s.

## Typed TypeScript for a deck

Generate slides from data, so adding a slide is adding an array entry:

```ts
import { defineScene } from "@motion-sdk/scene";
import type { Node, Shot } from "@motion-sdk/scene";

const slides = [
  { title: "Motion for agents", line: "Typed 3D scenes, rendered the same every time" },
  { title: "Validate, then render", line: "Every issue has a path and a suggested fix" },
  { title: "Ship everywhere", line: "WebGPU, WebGL2, native and MP4 from one file" },
];
const nodes: Record<string, Node> = {};
const shots: Shot[] = [];
slides.forEach((s, i) => {
  const x = i * 20;
  const t0 = i * 4;
  nodes[`title${i}`] = { transform: { position: [x - 3.6, 0.4, 0] }, text: { content: s.title, font: "display_black", size: 0.55, align: "left", max_width: 9, material: "white", animate_in: { preset: "fade_up", start: t0 + 0.3 } } };
  nodes[`line${i}`] = { transform: { position: [x - 3.6, -0.5, 0] }, text: { content: s.line, font: "inter", size: 0.24, align: "left", max_width: 9, material: "dim", animate_in: { preset: "fade_up", start: t0 + 0.6 } } };
  shots.push({ name: `slide${i}`, duration: 4, camera: { position: [x, 0.2, 9], target: [x, 0, 0], fov: 34 }, ...(i > 0 ? { transition: { whip: { duration: 0.3, angle: 0 } } } : {}) });
});

export default defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { linear_gradient: { from: "#101936", to: "#05060e", angle: 135 } } },
  materials: { white: { color: "#ffffff", unlit: true }, dim: { color: "#8b95b8", unlit: true } },
  nodes,
  shots,
  timeline: { duration: slides.length * 4, loop: "once" },
  exports: { deck: { preset: "slide_16x9", seamless_loop: false } },
});
```

## Present it live

Play the deck in a page and step with the arrow keys by seeking to each slide's start (the scene stays the single source of truth):

```typescript
import { createPlayer } from "@motion-sdk/core";
import deck from "./deck"; // the defineScene(...) module above

const canvas = document.querySelector("canvas")!;
const player = await createPlayer(canvas, deck, { autoplay: false });
const starts = [0, 4, 8];
let i = 0;
const go = (n: number) => { i = Math.max(0, Math.min(starts.length - 1, n)); player.seek(starts[i]); player.play(); };
addEventListener("keydown", (e) => { if (e.key === "ArrowRight") go(i + 1); if (e.key === "ArrowLeft") go(i - 1); });
go(0);
```

Pause at the end of each slide from `onFrame` (`if (player.time >= starts[i] + 3.9) player.pause()`).

## Rules

- Shots' durations must add up to the timeline `duration`, and each `duration * fps` must be whole (cuts on frames). The validator checks both.
- Slides are one-shots: `"loop": "once"`. Text entrances play once.
- Keynote type sizes: titles at 6%+ of frame height, body at 3%+. With `ortho_height: 10`, `size` 0.6 and 0.3.
- Give titles a `max_width` wide enough for one line, or leave room under them: a title that wraps grows downward into the next line of text. Render a still of every slide to catch it.
- Put the headline on a third, not dead centre; one hero move per slide; hold the final frame at least a second for the presenter.
- `high_key` rig and light gradients for a bright corporate deck; `studio_soft` on dark gradients for a launch.

## Check

`motion-sdk validate deck.json --final`, then a still from the middle of each shot (`--t 2`, `--t 6`, `--t 10`) and the export: `motion-sdk render deck.json --export deck`.

## Docs

- [Shots](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/shots.mdx), [2D Motion Graphics](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/motion-graphics.mdx) (shot transitions, layers, masks), [Text](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/text.mdx), [Nodes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/nodes.mdx) (HTML layouts), [Export](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/export.mdx)
- Related skills: `motion-sdk-motion-graphics` (flat title cards and kinetic type), `motion-sdk-data-viz`, `motion-sdk-product-showcase`, `motion-sdk-export`.

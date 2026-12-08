---
name: motion-sdk-data-viz
description: Animate data visualisations in 3D and 2D with Motion SDK - bar charts that grow, bar chart races and leaderboards, KPI counters and dashboards, radial and equalizer charts, stat slides and charts for explainer videos, generated from arrays in typed TypeScript (@motion-sdk/scene) and exported as MP4, GIF or a live web embed. Use when asked for an animated chart, data visualization, chart animation, bar race, counting numbers, infographic video or a 3D chart for a slide or report.
---

# Data Visualisation

Data lives in your code. Map an array to nodes and tracks in TypeScript, and the engine draws and animates it deterministically: the same data gives the same frames in the browser, in CI and in the exported MP4. No charting library, no DOM, no wall clock.

## The pattern

1. Put the data in a typed array at the top of the file.
2. Compute layout (x positions, heights) from the data: scale to the tallest value so the chart always fits.
3. For each datum, add a pivot node at the baseline and a child mesh offset by half its height, so scaling the pivot's y grows the bar from the floor, not from its middle.
4. Stagger entrances: `t0 = 0.3 + i * 0.25`.
5. Labels are `text` nodes. Numbers count with `text.dynamic.counter` (`from`, `to`, `duration`, `decimals`, `prefix`, `suffix`, `separator`).
6. Highlight one datum (the latest, the winner) with its own material and a little `emissive`.

```ts
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const data = [
  { label: "Jan", value: 32 }, { label: "Feb", value: 41 }, { label: "Mar", value: 38 },
  { label: "Apr", value: 56 }, { label: "May", value: 63 }, { label: "Jun", value: 79 },
];
const max = Math.max(...data.map((d) => d.value));
const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [40, 20] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
};
const tracks: Record<string, Track> = {};
data.forEach((d, i) => {
  const x = (i - (data.length - 1) / 2) * 1.7;
  const h = (d.value / max) * 5;
  const t0 = 0.3 + i * 0.25;
  nodes[`bar${i}`] = { transform: { position: [x, 0, 0], scale: [1, 0.001, 1] } };
  nodes[`body${i}`] = { parent: `bar${i}`, transform: { position: [0, 0.5, 0] }, mesh: mesh({ box: { size: [1.1, 1, 1.1] } }, { material: i === data.length - 1 ? "hot" : "bar" }) };
  nodes[`value${i}`] = { transform: { position: [x, h + 0.6, 0] }, opacity: 0, text: { content: String(d.value), font: "inter_bold", size: 0.4, dynamic: { counter: { from: 0, to: d.value, duration: 1.2 } } } };
  tracks[`grow${i}`] = track(`bar${i}`, "scale", [key(t0, [1, 0.001, 1], "ease_out_back"), key(t0 + 0.9, [1, h, 1])]);
  tracks[`show${i}`] = track(`value${i}`, "opacity", [key(t0 + 0.6, 0, "ease_out_quad"), key(t0 + 1.0, 1)]);
});

export default defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 4.2, 15], target: [0, 3.1, 0], fov: 38 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1c2540", outer: "#070a14" } } },
  post: { tone_mapping: "neutral", vignette: 0.25 },
  materials: {
    floor: { preset: "matte_clay", color: "#161b2b" },
    bar: { preset: "glossy_plastic", color: "#4c8dff" },
    hot: { preset: "glossy_plastic", color: "#ffb02e", emissive: "#ff8a00", emissive_intensity: 0.4 },
  },
  nodes,
  timeline: { duration: 5, loop: "once", tracks },
});
```

The full version with month labels and a title is [`examples/ts/prompts/bar-chart-rise.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/bar-chart-rise.ts).

## Worked example: two bars, emitted JSON

What the loop above emits, cut down to two bars. Every block like this in the skills is validated in CI.

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "position": [0, 3.2, 11], "target": [0, 2.2, 0], "fov": 38 },
  "lighting": { "rig": "studio_soft" },
  "environment": { "background": { "radial_gradient": { "inner": "#1c2540", "outer": "#070a14" } } },
  "post": { "tone_mapping": "neutral", "vignette": 0.25 },
  "materials": {
    "floor": { "preset": "matte_clay", "color": "#161b2b" },
    "bar": { "preset": "glossy_plastic", "color": "#4c8dff" },
    "hot": { "preset": "glossy_plastic", "color": "#ffb02e", "emissive": "#ff8a00", "emissive_intensity": 0.4 }
  },
  "nodes": {
    "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [40, 20] } }, "material": "floor" } },
    "bar0": { "transform": { "position": [-1, 0, 0], "scale": [1, 0.001, 1] } },
    "body0": { "parent": "bar0", "transform": { "position": [0, 0.5, 0] }, "mesh": { "geometry": { "box": { "size": [1.1, 1, 1.1] } }, "material": "bar" } },
    "value0": { "transform": { "position": [-1, 2.6, 0] }, "opacity": 0, "text": { "content": "41", "font": "inter_bold", "size": 0.4, "dynamic": { "counter": { "from": 0, "to": 41, "duration": 1.2 } } } },
    "bar1": { "transform": { "position": [1, 0, 0], "scale": [1, 0.001, 1] } },
    "body1": { "parent": "bar1", "transform": { "position": [0, 0.5, 0] }, "mesh": { "geometry": { "box": { "size": [1.1, 1, 1.1] } }, "material": "hot" } },
    "value1": { "transform": { "position": [1, 4.6, 0] }, "opacity": 0, "text": { "content": "79", "font": "inter_bold", "size": 0.4, "dynamic": { "counter": { "from": 0, "to": 79, "duration": 1.2 } } } }
  },
  "timeline": {
    "duration": 4,
    "loop": "once",
    "tracks": {
      "grow0": { "target": "bar0", "property": "scale", "keyframes": [{ "t": 0.3, "value": [1, 0.001, 1], "easing": "ease_out_back" }, { "t": 1.2, "value": [1, 2, 1] }] },
      "show0": { "target": "value0", "property": "opacity", "keyframes": [{ "t": 0.9, "value": 0, "easing": "ease_out_quad" }, { "t": 1.3, "value": 1 }] },
      "grow1": { "target": "bar1", "property": "scale", "keyframes": [{ "t": 0.55, "value": [1, 0.001, 1], "easing": "ease_out_back" }, { "t": 1.45, "value": [1, 4, 1] }] },
      "show1": { "target": "value1", "property": "opacity", "keyframes": [{ "t": 1.15, "value": 0, "easing": "ease_out_quad" }, { "t": 1.55, "value": 1 }] }
    }
  }
}
```

## Chart recipes

Each has a reference scene and a copy-paste prompt on [motionsdk.dev/prompts](https://motionsdk.dev/prompts).

| Chart | How | Reference |
| --- | --- | --- |
| 3D bars that grow | pivot at the floor, scale y, staggered `ease_out_back`, counters | [`bar-chart-rise.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/bar-chart-rise.ts) |
| Bar chart race / leaderboard | orthographic camera; each row is a group whose `position` track moves to its rank at each key time; bar `scale` x and a matching `position` x shift so bars grow from the left | [`leaderboard-race.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/leaderboard-race.ts) |
| KPI cards / dashboard | `rounded_box` cards, `unlit` materials, counters with `prefix`, `suffix`, `separator: ","` | [`kpi-counter-wall.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/kpi-counter-wall.ts) |
| Radial / equalizer | `mesh.instances` `ring`, or a loop of nodes around a circle with per-bar scale tracks | [`radial-equalizer.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/radial-equalizer.ts) |
| One big stat slide | orthographic, `display_black` counter with `decimals` and `suffix`, `slide_16x9` export | [`stat-slide.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/stat-slide.ts) |
| Process / pipeline diagram | boxes, connectors and labels revealed in order | [`pipeline-explainer.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/pipeline-explainer.ts) |

## Rules

- **Flat or 3D?** Orthographic + `unlit` materials for dashboards, races and slides (crisp, on-brand colours, no shading). Perspective + a light rig + glossy materials for a hero chart.
- **Thousands of points:** one node with `mesh.instances` (`grid`, `list`, `scatter`, `path`) is one draw call. Don't make a node per point.
- **Category labels stand up.** Labels laid flat on the floor (`rotation: [-90, 0, 0]`) are unreadable from a low chart camera; place them upright just below the bars, or raise the camera.
- **Readable type:** with `ortho_height: 10`, labels at `size` 0.3 or more, headline numbers 0.7 or more.
- **Counters need room:** `content` is the layout text, so set it to the final value (formatted) so the number doesn't reflow while it counts.
- **Sources:** put a small "Source: ..." line on any chart that leaves your machine.
- **Live data:** in the browser, send `player.patch(...)` with path-checked `patch.replace("/nodes/bar3/transform/scale", [1, h, 1])` to update a bar, or swap the whole scene with `player.load(scene)`.

## Check

`tsc --noEmit`, then `motion-sdk validate scene.json --final`, render the last frame (`motion-sdk render scene.json --t 4.9 -o end.png`) and check that every label is readable and nothing leaves the frame. `motion-sdk verify` can assert it: `expect("value5").staysInFrame()`.

## Docs

- [Text](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/text.mdx) (dynamic counters), [Instancing](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/instancing.mdx), [Timeline](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/timeline.mdx), [2D Motion Graphics](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/motion-graphics.mdx)
- Related skills: `motion-sdk-slides` (put the chart in a deck), `motion-sdk-export` (MP4 and GIF), `motion-sdk-web-embed` (live on a page).

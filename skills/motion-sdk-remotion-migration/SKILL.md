---
name: motion-sdk-remotion-migration
description: Convert Remotion to Motion SDK, or add real 3D to a Remotion project. Maps Composition, useCurrentFrame, useVideoConfig, interpolate, spring, Easing, Sequence, Series, TransitionSeries, AbsoluteFill, staticFile, Img, Audio, Video, renderMedia, the Remotion CLI, Player and @remotion/three onto a typed, deterministic 3D scene that renders to MP4, GIF and PNG headless and plays live on WebGPU and WebGL2. Use when someone wants a Remotion alternative for 3D motion graphics, Remotion 3D without hand-written React Three Fiber, to convert or port a Remotion composition, or to render Motion SDK clips into a Remotion video as layers.
---

# Remotion to Motion SDK

Remotion renders React components frame by frame in a browser, so anything the DOM can draw is available. Motion SDK renders a typed 3D scene document with its own GPU renderer. Porting means reading each component for **what is on screen** and **how it moves over time**, then writing that as nodes and timeline tracks. There are no hooks, no components and no per-frame code: time is a track value, not a function call.

Work in this order: decide whether to port at all (next section), map the composition, port one composition end to end, render stills to compare, then port the rest.

## Stay, switch or combine

Be honest with the user here. The tools solve different problems.

**Stay on Remotion when the video is mostly DOM:**
- Layout-heavy 2D: dashboards, UI walkthroughs, subtitles over footage, code screencasts, anything built from existing React components or a design system.
- Arbitrary CSS: filters, `box-shadow`, `backdrop-filter`, blend modes, masks, web fonts, CSS animations.
- Video editing: trimming, cutting and layering MP4 footage, `<OffthreadVideo>`, video textures. **Motion SDK has no video layers or video textures.**
- Lottie, GIFs, iframes, maps, charts from a React chart library, or data you fetch with `delayRender()`.
- Distributed cloud rendering (Remotion Lambda, Cloud Run). Motion SDK renders with its CLI on one machine.

**Switch to Motion SDK when the video is mostly 3D or must be deterministic data:**
- Product shots, logos and type with real lighting, materials, depth of field, bloom and shadows, without writing a React Three Fiber scene.
- Physics (rigid bodies, shattering, cloth), Gaussian splats, terrain, sky, water, particles, instancing.
- The same file must render to MP4 headless **and** play live in a web page with hover and click states (`state_machines`), with no React runtime.
- Agents author it: a scene is JSON with a schema, a validator that returns JSON Patch fixes, and `verify` checks on the evaluated timeline.

**Combine them** when a Remotion video needs a 3D moment: render the Motion SDK scene to MP4 or a transparent PNG sequence and drop it into the Remotion composition (see [Use alongside Remotion](#use-alongside-remotion)). This is often the best answer.

What Motion SDK does not have, plainly: no React, no DOM, no arbitrary CSS, no custom shaders, no video file layers, no Lottie, no web fonts (text uses the bundled fonts `inter`, `inter_bold`, `space_grotesk`, `jetbrains_mono`, `playfair_display`, `display_black`), no `fetch` at render time and no cloud render farm. The `html` node lays out a subset of HTML and CSS (Flexbox, Grid, Block; background, border, radius, colour, font size and weight, padding, margin, opacity) as 3D panels and text, but it is not a browser.

## Mapping

| Remotion | Motion SDK |
| --- | --- |
| `<Composition id width height fps durationInFrames>` | `canvas: { width, height, fps }` and `timeline.duration = durationInFrames / fps`. One scene file per composition; `id` becomes the file name. |
| `defaultProps`, `inputProps`, `calculateMetadata()` | A TypeScript function that takes the props and returns `defineScene({...})`. Compute metadata before you build the scene. |
| `useCurrentFrame()` | No hook. Every key has a time in **seconds**: `t = frame / fps`. In the browser player, `onFrame(t)` reports the time. |
| `useVideoConfig()` | The values you put in `canvas`. |
| `interpolate(frame, [f0, f1], [a, b])` | A track with two keys: `key(f0 / fps, a)`, `key(f1 / fps, b)`. More input points become more keys. |
| `extrapolateLeft/Right: "clamp"` | The default: tracks hold the first value before the first key and the last value after the last key. |
| `extrapolate: "extend"` (Remotion's default) | No extrapolation. Add a final key at the end of the timeline with the value the line would reach. |
| `Easing.out(Easing.cubic)`, `Easing.inOut(Easing.quad)`, `Easing.in(Easing.sin)`, `Easing.exp` | `ease_out_cubic`, `ease_in_out_quad`, `ease_in_sine`, `ease_*_expo`. The easing goes on the key that **starts** the segment. |
| `Easing.bezier(x1, y1, x2, y2)` | `{ "cubic_bezier": [x1, y1, x2, y2] }` |
| `Easing.back()`, `Easing.elastic()`, `Easing.bounce` | `ease_out_back` (also `ease_in_back`, `ease_in_out_back`), `ease_out_elastic`, `ease_out_bounce`. There are no in/in-out versions of elastic and bounce. |
| `spring({ frame, fps, config: { damping, stiffness, mass } })` | The track's `spring: { stiffness, damping, mass }`, with a key at the start value and an instant key at the target. It is the same damped spring and uses the same units. Measured against the closed form for `damping 12, stiffness 100`, it stays within 0.02. Defaults differ: Remotion uses 10/100/1, Motion 26/170/1. |
| `spring({ ..., delay })` | Hold the start value until `delay / fps`, then jump the target there. |
| `spring({ durationInFrames })` | An easing spring stretched to fit a segment: `key(t0, a, spring({ stiffness, damping }))`, `key(t1, b)`. Or use the presets `spring_gentle`, `spring_bouncy`, `spring_snappy`. |
| `interpolateColors(frame, [f0, f1], ["#a", "#b"])` | A `color` track with two hex keys. |
| `<AbsoluteFill>` | The full frame. For pixel-faithful 2D, use an orthographic camera with `ortho_height = height / 100`, so 1 unit = 100 px, the origin is the centre and y points up. |
| CSS `translateX/Y(px)`, `scale()`, `rotate(deg)`, `opacity` | `position` (px / 100, **y flipped**), `scale`, `rotation: [0, 0, -deg]` (CSS rotates clockwise), `opacity`. |
| `fontSize` | Text `size` is the **cap height** in world units: about `0.72 * fontSize / 100` for Inter. |
| `<div>` flex layouts | Compute positions, or keep the markup in an `html` node (Flexbox, Grid, Block). Elements with an `id` become `<node>#<id>` children that you can keyframe. |
| `<Sequence from durationInFrames>` | Add `from / fps` to every key of the children. To unmount, cut opacity to 0 at `(from + durationInFrames) / fps`. There is no local frame, only global time. |
| `<Series>`, `<Series.Sequence>` | Running offsets in TypeScript, or `shots`: one shot per scene, each with its own camera, scenes placed side by side in the world (see `motion-sdk-slides`). |
| `<TransitionSeries>` with `fade()`, `wipe()`, `slide()` | A shot `transition`: `fade`, `wipe`, `whip` or `flash`. Shots cut back to back and the total is the sum of the shot durations. In Remotion, transitions overlap scenes and shorten the total, so check the length again. |
| `<Img src={staticFile("logo.png")}>` | `textures: { logo: { src: "logo.png" } }`, then a `plane` with a material whose `map` is `"logo"`. For SVG logos use an `svg` node: it draws the vector shapes and makes each element with an `id` a node you can animate. |
| `staticFile("x")` | A path relative to the scene file (CLI), or `textureBase`/`fontBase` in the browser player. |
| `<Audio src volume>` | `audio: [{ "src": "music.wav", "volume": 0.5, "start": 0, "fade_out": 1 }]`, WAV files only. |
| `<Video>`, `<OffthreadVideo>`, video textures | **Not supported.** Keep the footage in Remotion and layer a Motion SDK render over or under it. |
| `@remotion/captions` | `exports.<name>.captions: [{ start, end, text }]` (burned in). |
| `@remotion/three` `<ThreeCanvas>` | The whole scene. Meshes, materials, lights and camera map as in `motion-sdk-threejs-migration`; `useCurrentFrame()` inside R3F becomes tracks. |
| `@remotion/player` `<Player>` | `createPlayer(canvas, scene, { autoplay, onFrame })` from `@motion-sdk/core`, plus `state_machines` for interaction. |
| `npx remotion render src/index.ts LaunchTitle out.mp4` | `motion-sdk render launch-title.json --export video -o out.mp4` |
| `npx remotion still ... --frame=90` | `motion-sdk render launch-title.json --t 3 -o still.png` (`t = frame / fps`) |
| `renderMedia()`, `renderStill()` | Run the CLI from Node (`child_process.execFile`). There is no Node render API. |
| Remotion Studio | Render stills at key times and look at them, or play the scene with the browser player. There is no timeline editor. |
| Remotion Lambda | Not available. Render with the CLI on any machine; it also renders on CPU through Vulkan (lavapipe) in CI. |

## Worked port: a launch title

A typical Remotion composition: a badge springs in, the title fades and rises, and a subtitle arrives in a `<Sequence>` two seconds in.

```tsx
// src/Root.tsx
import { Composition } from "remotion";
import { LaunchTitle } from "./LaunchTitle";

export const RemotionRoot = () => (
  <Composition id="LaunchTitle" component={LaunchTitle} durationInFrames={150} fps={30} width={1920} height={1080}
    defaultProps={{ title: "Ship it in 3D", subtitle: "Now on npm" }} />
);

// src/LaunchTitle.tsx
import { AbsoluteFill, Easing, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

const Subtitle: React.FC<{ text: string }> = ({ text }) => {
  const frame = useCurrentFrame(); // local to the Sequence
  const opacity = interpolate(frame, [0, 15], [0, 1], { extrapolateRight: "clamp" });
  return <p style={{ color: "#9aa3c7", fontSize: 56, opacity, margin: 0 }}>{text}</p>;
};

export const LaunchTitle: React.FC<{ title: string; subtitle: string }> = ({ title, subtitle }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 100, mass: 1 } });
  const opacity = interpolate(frame, [15, 35], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const y = interpolate(frame, [15, 35], [40, 0], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  return (
    <AbsoluteFill style={{ background: "linear-gradient(135deg, #0b1026, #05060e)", justifyContent: "center", alignItems: "center" }}>
      <div style={{ width: 220, height: 220, borderRadius: 48, background: "#b6f23a", transform: `scale(${pop})` }} />
      <h1 style={{ color: "white", fontSize: 120, opacity, transform: `translateY(${y}px)` }}>{title}</h1>
      <Sequence from={60} layout="none"><Subtitle text={subtitle} /></Sequence>
    </AbsoluteFill>
  );
};
```

The same composition as a Motion SDK scene. The badge becomes a real lit 3D rounded box, and the timing is identical (frame 15 is `t = 0.5`, frame 35 is `t = 1.1667`):

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 30 },
  "camera": { "projection": "orthographic", "ortho_height": 10.8, "position": [0, 0, 10], "target": [0, 0, 0] },
  "environment": { "background": { "linear_gradient": { "from": "#0b1026", "to": "#05060e", "angle": 135 } } },
  "lighting": { "rig": "studio_soft" },
  "materials": {
    "lime": { "color": "#b6f23a", "roughness": 0.35 },
    "white": { "color": "#ffffff", "unlit": true },
    "dim": { "color": "#9aa3c7", "unlit": true }
  },
  "nodes": {
    "badge": { "transform": { "position": [0, 2.3, 0] }, "mesh": { "geometry": { "rounded_box": { "size": [2.2, 2.2, 1.0], "radius": 0.45 } }, "material": "lime" } },
    "title": { "text": { "content": "Ship it in 3D", "font": "inter_bold", "size": 0.86, "align": "center", "material": "white" } },
    "subtitle": { "transform": { "position": [0, -1.5, 0] }, "text": { "content": "Now on npm", "font": "inter", "size": 0.4, "align": "center", "material": "dim" } }
  },
  "timeline": {
    "duration": 5,
    "loop": "once",
    "tracks": {
      "badge_pop": { "target": "badge", "property": "scale", "spring": { "stiffness": 100, "damping": 12, "mass": 1 }, "keyframes": [
        { "t": 0, "value": [0, 0, 0] }, { "t": 0.001, "value": [1, 1, 1] } ] },
      "title_fade": { "target": "title", "property": "opacity", "keyframes": [
        { "t": 0.5, "value": 0 }, { "t": 1.1667, "value": 1 } ] },
      "title_rise": { "target": "title", "property": "position", "keyframes": [
        { "t": 0.5, "value": [0, -0.4, 0], "easing": "ease_out_cubic" }, { "t": 1.1667, "value": [0, 0, 0] } ] },
      "subtitle_fade": { "target": "subtitle", "property": "opacity", "keyframes": [
        { "t": 0, "value": 0 }, { "t": 2, "value": 0 }, { "t": 2.5, "value": 1 } ] }
    }
  },
  "exports": { "video": { "preset": "x_16x9", "seamless_loop": false }, "poster": { "preset": "slide_still" } }
}
```

What changed and why:
- `translateY(40px)` down became `y = -0.4`: 100 px per unit, and world y points up.
- The `spring()` became a track spring with the same config. The two keys make the target jump from 0 to 1 at the start, and the spring follows it, overshoots and settles like Remotion's.
- `<Sequence from={60}>` became a hold at opacity 0 until `t = 2` (60 / 30).
- `fontSize: 120` became a cap height of `0.86`.

As TypeScript, the props stay props, and the frame numbers stay visible through a `sec()` helper:

```ts
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";

const fps = 30;
const sec = (frame: number) => Number((frame / fps).toFixed(4));

export function launchTitle(props: { title: string; subtitle: string }) {
  return defineScene({
    canvas: { width: 1920, height: 1080, fps },
    camera: { projection: "orthographic", ortho_height: 10.8, position: [0, 0, 10], target: [0, 0, 0] },
    environment: { background: { linear_gradient: { from: "#0b1026", to: "#05060e", angle: 135 } } },
    lighting: { rig: "studio_soft" },
    materials: {
      lime: { color: "#b6f23a", roughness: 0.35 },
      white: { color: "#ffffff", unlit: true },
      dim: { color: "#9aa3c7", unlit: true },
    },
    nodes: {
      badge: { transform: { position: [0, 2.3, 0] }, mesh: mesh({ rounded_box: { size: [2.2, 2.2, 1], radius: 0.45 } }, { material: "lime" }) },
      title: { text: text(props.title, { font: "inter_bold", size: 0.86, align: "center", material: "white" }) },
      subtitle: { transform: { position: [0, -1.5, 0] }, text: text(props.subtitle, { font: "inter", size: 0.4, align: "center", material: "dim" }) },
    },
    timeline: {
      duration: sec(150),
      loop: "once",
      tracks: {
        badge_pop: track("badge", "scale", [key(0, [0, 0, 0]), key(0.001, [1, 1, 1])], { spring: { stiffness: 100, damping: 12, mass: 1 } }),
        title_fade: track("title", "opacity", [key(sec(15), 0), key(sec(35), 1)]),
        title_rise: track("title", "position", [key(sec(15), [0, -0.4, 0], "ease_out_cubic"), key(sec(35), [0, 0, 0])]),
        subtitle_fade: track("subtitle", "opacity", [key(0, 0), key(sec(60), 0), key(sec(75), 1)]),
      },
    },
    exports: { video: { preset: "x_16x9", seamless_loop: false }, poster: { preset: "slide_still" } },
  });
}

export default launchTitle({ title: "Ship it in 3D", subtitle: "Now on npm" });
```

Render and compare against Remotion stills at the same frames:

```bash
motion-sdk validate launch-title.json --final
motion-sdk render launch-title.json --t 0.3 -o f009.png   # frame 9: badge overshooting
motion-sdk render launch-title.json --t 3 -o f090.png     # frame 90: everything in
motion-sdk render launch-title.json --export video        # MP4
```

### Then go 3D

This is the step that would need `@remotion/three` and a hand-written R3F scene in Remotion. Swap the orthographic camera for a perspective one framed the same way, extrude the title and let the badge tumble in:

```jsonc
"camera": { "position": [2.5, 1.2, 19.8], "target": [0, 0.4, 0], "fov": 30 },
"title": { "text": { "content": "Ship it in 3D", "font": "inter_bold", "size": 0.86, "align": "center", "depth": 0.18, "material": "white" } },
"badge_spin": { "target": "badge", "property": "rotation", "spring": { "stiffness": 60, "damping": 8, "mass": 1 },
  "keyframes": [ { "t": 0, "value": [0, -120, 0] }, { "t": 0.001, "value": [-12, 28, 0] } ] }
```

The height visible at the target is `2 * distance * tan(fov / 2)`. At fov 30, a distance of about 20 shows 10.8 units, so the layout carries over unchanged. Make the extruded text's material lit (drop `unlit`) so its sides catch the light.

## Use alongside Remotion

Keep Remotion for the edit and render the 3D in Motion SDK. Match the fps and size to the composition.

```bash
# Opaque clip
motion-sdk render hero.json --export video -o public/motion/hero.mp4
# Transparent overlay: set "environment": { "background": "transparent" } in the scene first
motion-sdk render hero.json --format png-sequence --fps 30 -o public/motion/hero   # frame_00000.png, frame_00001.png, ...
# Poster still
motion-sdk render hero.json --t 2.5 -o public/motion/hero.png
```

```tsx
import { AbsoluteFill, Img, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";

const HeroOverlay = () => {
  const frame = useCurrentFrame(); // local to the Sequence, so it starts at frame_00000
  return <Img src={staticFile(`motion/hero/frame_${String(frame).padStart(5, "0")}.png`)} />;
};

export const Edit = () => (
  <AbsoluteFill>
    <OffthreadVideo src={staticFile("footage/demo.mp4")} />
    <Sequence from={45} durationInFrames={120}><HeroOverlay /></Sequence>
    <Sequence from={180}><OffthreadVideo src={staticFile("motion/hero.mp4")} /></Sequence>
  </AbsoluteFill>
);
```

The PNG sequence keeps alpha, which an MP4 cannot. Renders are deterministic, so you can re-render a clip after a scene edit without retiming the edit.

## Checklist

1. Write down the composition's size, fps and duration, and every `interpolate`, `spring` and `<Sequence>` with its frame numbers.
2. List anything that needs the DOM: footage, CSS effects, web fonts, Lottie, charts. Leave those in Remotion and plan a [combined](#use-alongside-remotion) render.
3. Port the layout with the orthographic 100 px camera, then convert frames to seconds.
4. Run `motion-sdk validate --final`, then render stills at the frames you wrote down and compare them with `npx remotion still`.
5. Only then add the 3D: perspective camera, depth, lights, materials (see `motion-sdk-product-showcase`, `motion-sdk-motion-graphics`).

Remotion is made by Remotion AG and is not affiliated with Motion SDK. This guide only maps concepts between the two; check each project's license for your use. Motion SDK is MIT OR Apache-2.0.

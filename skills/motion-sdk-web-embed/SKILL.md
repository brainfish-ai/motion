---
name: motion-sdk-web-embed
description: Put a Motion SDK 3D scene on a website - a WebGPU hero section with automatic WebGL2 fallback, React and Next.js components, transparent backgrounds over HTML, hover, click and scroll interactions with state machines, orbit controls, live patches from an agent or app state, and scroll-driven animation, using createPlayer from @motion-sdk/core. Use when asked for a 3D hero, interactive 3D on a landing page, a WebGPU canvas in React or Next.js, a 3D website section, scroll animation in 3D, or to embed a Motion SDK scene in an app.
---

# Web Embed: 3D on a Page

`@motion-sdk/core` runs a scene in a `<canvas>`: Rust compiled to WebAssembly, WebGPU when the browser has it, WebGL2 otherwise (it swaps automatically if WebGPU fails or the device is lost). One wasm call per frame; you write a scene, not a render loop.

```bash
npm i @motion-sdk/core @motion-sdk/scene
```

## Minimal

```typescript
import { createPlayer } from "@motion-sdk/core";
import scene from "./hero-scene"; // a defineScene(...) default export

const canvas = document.querySelector<HTMLCanvasElement>("#hero")!;
const player = await createPlayer(canvas, scene, { maxPixelRatio: 2, onError: console.warn });
```

- The canvas draws at its CSS size times `devicePixelRatio` (capped by `maxPixelRatio`). Size it with CSS (`width: 100%; height: 70vh`).
- The right bundle loads on demand: the lean WebGPU player; `authoring` for prefabs, models and full validation; `splats`; `physics`. Each is picked from the first scene (`"auto"`); pass `true` if those features will be streamed in later.
- **Fonts:** text loads font files on demand from `fontBase` (default `/fonts/`). Serve the `.ttf` files from the repo's [`crates/motion-sdk-render/assets/fonts`](https://github.com/brainfish-ai/motion/tree/main/crates/motion-sdk-render/assets/fonts) there (they're OFL), or set `fontBase` to where you host them. Texture and model `src` paths resolve against `textureBase` (default: the page).

## React / Next.js

```tsx
"use client";
import { useEffect, useRef } from "react";
import type { Scene } from "@motion-sdk/scene";

export function MotionCanvas({ scene, className }: { scene: Scene; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let player: { destroy(): void } | undefined;
    let cancelled = false;
    import("@motion-sdk/core").then(async ({ createPlayer }) => {
      if (!ref.current || cancelled) return;
      const p = await createPlayer(ref.current, scene, { onError: console.warn });
      if (cancelled) p.destroy(); else player = p;
    });
    return () => { cancelled = true; player?.destroy(); };
  }, [scene]);
  return <canvas ref={ref} className={className} aria-label="3D animation" />;
}
```

- Import the player dynamically inside the effect: it touches `window` and WebGPU, so it must not run during server rendering.
- The packages ship TypeScript source. In Next.js add `transpilePackages: ["@motion-sdk/core", "@motion-sdk/scene"]` to `next.config`.
- After a WebGL2 fallback the player swaps in a fresh canvas element; read `player.canvas` rather than holding the old ref for later DOM work.
- `reactStrictMode` mounts twice in development; the `cancelled` flag and `destroy()` keep it to one engine.

## Worked example: transparent hero with a hover state

The background is `transparent`, so your page's HTML and CSS gradient show through. Hovering the orb grows it on a spring; clicking it switches to a "pressed" glow.

```json
{
  "camera": { "position": [0, 0.4, 6], "target": [0, 0.2, 0], "fov": 35 },
  "lighting": { "rig": "neon_rim" },
  "environment": { "background": "transparent" },
  "post": { "bloom": 0.8, "tone_mapping": "agx" },
  "materials": {
    "orb": { "preset": "glossy_plastic", "color": "#6aa8ff", "emissive": "#3d6bff", "emissive_intensity": 0.3 }
  },
  "nodes": {
    "orb": { "interactive": true, "transform": { "position": [0, 0.2, 0] }, "mesh": { "geometry": { "sphere": { "radius": 1 } }, "material": "orb" } }
  },
  "state_machines": {
    "orb": {
      "initial": "idle",
      "states": {
        "idle": {},
        "hover": { "set": [{ "target": "orb", "property": "scale", "value": [1.15, 1.15, 1.15] }] },
        "pressed": { "set": [{ "target": "orb", "property": "scale", "value": [0.92, 0.92, 0.92] }, { "target": "orb", "property": "emissive_intensity", "value": 2.5 }] }
      },
      "transitions": [
        { "from": "idle", "to": "hover", "trigger": { "hover_enter": { "node": "orb" } }, "easing": "spring_snappy" },
        { "from": "hover", "to": "idle", "trigger": { "hover_leave": { "node": "orb" } }, "easing": "spring_bouncy" },
        { "from": "hover", "to": "pressed", "trigger": { "click": { "node": "orb" } }, "easing": "spring_snappy", "duration": 0.3 },
        { "from": "pressed", "to": "idle", "trigger": { "hover_leave": { "node": "orb" } }, "easing": "spring_bouncy" }
      ]
    }
  },
  "timeline": {
    "duration": 6,
    "loop": "loop",
    "tracks": {
      "float": { "target": "orb", "property": "position", "curve": "smooth", "keyframes": [
        { "t": 0, "value": [0, 0.2, 0] },
        { "t": 3, "value": [0, 0.45, 0] },
        { "t": 6, "value": [0, 0.2, 0] }
      ] }
    }
  }
}
```

A grid of clickable orbs with a keyboard reset: [`examples/ts/prompts/click-orb-collector.ts`](https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts/click-orb-collector.ts). A full interactive card: [`examples/interactive-state-machine.json`](https://github.com/brainfish-ai/motion/blob/main/examples/interactive-state-machine.json).

## Interaction

| Want | Use |
| --- | --- |
| Hover, click a 3D object | `"interactive": true` on the node + a state machine with `hover_enter`, `hover_leave`, `click` (events bubble to ancestors) |
| Animate as the section scrolls into view | `in_view` trigger, or `scroll` to scrub; page scroll maps to the scene's scroll input (`trackScroll: true` by default) |
| A scroll-scrubbed story | a state whose `scrub` drives a clip's time from the scroll input |
| Keyboard | `key` trigger in the scene, or `player.key("Escape")` from your code |
| Your app tells the scene something | `player.event("checkout")` + an `event` trigger |
| Read state back | `player.machineStates()` (e.g. `{ orb: "hover" }`) |
| Drag to orbit | `orbitControls(player, canvas, { target, autoRotate: 8 })` from `@motion-sdk/core/controls` |
| Change the scene live (an agent streaming edits, app data) | `player.patch(patch.replace("/materials/orb/color", "#ff4d8d"))` with path-checked `patch.*` from `@motion-sdk/scene`; a rejected patch changes nothing and calls `onError` |
| Move things every frame from your own logic (games, cursors) | `onFrame` + `player.nodeIndex(id)` + `player.setTransforms(records)`, `player.setCamera(...)` |

## Performance and polish

- Pause off-screen: an `IntersectionObserver` calling `player.pause()` / `player.play()`.
- Respect `prefers-reduced-motion`: `autoplay: false` and `player.seek(t)` to a good poster time.
- Show a poster image (`motion-sdk render scene.json --t 2 -o poster.png`) under the canvas until the player resolves, so the hero never flashes empty.
- Keep the scene lean for the default bundle: primitives, presets, `instances`, no prefabs or models unless needed (those pull the larger authoring bundle).
- `player.stats` has live frame counters; `player.adapter()` tells you which GPU path you got.
- Always `player.destroy()` when the component unmounts.

## Docs

- [Player API](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/player.mdx), [State Machines](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/state-machines.mdx), [Runtimes](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/runtimes.mdx), [Streaming](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/concepts/streaming.mdx), [Patches](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/patch.mdx)
- Related skills: `motion-sdk-product-showcase` (the hero object), `motion-sdk-motion` (state machines, springs), `motion-sdk-threejs-migration`.

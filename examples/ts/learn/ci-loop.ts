/**
 * Learn: "Render 3D video headlessly in CI". A four-second seamless loop:
 * a gold knot turns once while three rings counter-rotate. The last frame
 * leads back into the first, so `--require-seamless` passes.
 *
 *   npx tsx examples/ts/learn/ci-loop.ts > loop.json
 *   motion-sdk render loop.json --preset x_16x9 --require-seamless -o loop.mp4
 */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const spin = (target: string, from: [number, number, number], to: [number, number, number]) =>
  track(target, "rotation", [key(0, from, "linear"), key(4, to)]);

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  seed: 3,
  camera: { position: [0, 0.4, 8.8], target: [0, 0, 0], fov: 34 },
  lighting: { rig: "dramatic_noir" },
  environment: { background: { radial_gradient: { inner: "#1c1a16", outer: "#050505" } } },
  post: { tone_mapping: "agx", bloom: 0.5, vignette: 0.35 },
  materials: {
    gold: { preset: "gold" },
    ring: { preset: "brushed_metal", color: "#9aa0a8" },
  },
  nodes: {
    knot: { mesh: mesh({ torus_knot: { radius: 0.9, tube: 0.26, p: 2, q: 3 } }, { material: "gold" }) },
    ring_a: { mesh: mesh({ torus: { radius: 2.0, tube: 0.025 } }, { material: "ring" }) },
    ring_b: { mesh: mesh({ torus: { radius: 2.25, tube: 0.02 } }, { material: "ring" }) },
    ring_c: { mesh: mesh({ torus: { radius: 2.5, tube: 0.015 } }, { material: "ring" }) },
    dust: { particles: { preset: "sparkles", count: 120, lifetime: 4, size: 0.025, emitter: { sphere: { radius: 3.2 } }, glow: 2, speed: 0.08 } },
  },
  timeline: {
    duration: 4,
    loop: "loop",
    tracks: {
      knot_spin: spin("knot", [0, 0, 0], [0, 360, 0]),
      a: spin("ring_a", [70, 0, 0], [70, 0, 360]),
      b: spin("ring_b", [70, 0, 20], [70, 0, -340]),
      c: spin("ring_c", [75, 0, 40], [75, 0, 400]),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;

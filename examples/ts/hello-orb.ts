/**
 * A small typed scene with animation, plus the patches an agent would stream
 * to change it live. Run it to print the JSON:
 *
 *   node examples/ts/hello-orb.ts
 */
import { defineScene, key, mesh, patch, spring, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  environment: { background: { radial_gradient: { inner: "#1a1f3a", outer: "#06070d" } } },
  materials: {
    chrome: { preset: "chrome" },
    title: { color: "#ffffff", unlit: true },
  },
  nodes: {
    orb: { mesh: mesh({ sphere: { radius: 1 } }, { material: "chrome" }) },
    title: { transform: { position: [0, -1.8, 0] }, text: text("hello", { size: 0.5, material: "title" }) },
  },
  timeline: {
    duration: 3,
    tracks: {
      bob: track("orb", "position", [key(0, [0, 0, 0]), key(1.5, [0, 0.6, 0], spring({ damping: 10 })), key(3, [0, 0, 0])]),
      spin: track("orb", "rotation", [key(0, [0, 0, 0], "linear"), key(3, [0, 360, 0])]),
      fade: track("title", "opacity", [key(0, 0), key(0.6, 1, "ease_out_cubic")]),
    },
  },
});

/** Live edits: paths and values are checked against the scene types. */
export const edits = [
  patch.replace("/materials/chrome/color", "#ffcc66"),
  patch.add("/nodes/ring", { mesh: mesh({ torus: { radius: 1.6, tube: 0.05 } }, { material: "chrome" }) }),
  patch.add("/timeline/tracks/ring_spin", track("ring", "rotation", [key(0, [90, 0, 0]), key(3, [90, 360, 0])])),
];

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

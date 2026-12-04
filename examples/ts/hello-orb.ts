/**
 * A small typed scene with animation, plus the patches an agent would stream
 * to change it live. Run it to print the JSON:
 *
 *   node examples/ts/hello-orb.ts
 */
import { defineScene, key, mesh, patch, spring, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0.9, 7.2], target: [0, -0.25, 0], fov: 36 },
  lighting: {
    rig: "studio_soft",
    lights: {
      rim: {
        spot: { color: "#9fc0ff", intensity: 9, position: [-3, 3, -3], target: [0, 0.3, 0], angle: 35, penumbra: 0.6 },
      },
    },
  },
  environment: {
    background: { radial_gradient: { inner: "#1c2444", outer: "#05060c" } },
    reflections: "studio",
  },
  post: { bloom: 0.25, vignette: 0.35, grain: 0.03, tone_mapping: "agx", msaa: 8 },
  materials: {
    chrome: { preset: "chrome", roughness: 0.06 },
    plinth: { preset: "velvet", color: "#0a0c18" },
    trim: { preset: "gold", roughness: 0.2 },
    title: { color: "#f1eee6", metalness: 0.05, roughness: 0.45 },
    kicker: { color: "#aab6da", unlit: true },
  },
  nodes: {
    orb: { transform: { position: [0, 0.35, 0] }, mesh: mesh({ sphere: { radius: 1 } }, { material: "chrome" }) },
    plinth: {
      transform: { position: [0, -1.02, 0] },
      mesh: mesh({ cylinder: { radius: 1.35, height: 0.26 } }, { material: "plinth" }),
    },
    plinth_ring: {
      transform: { position: [0, -0.89, 0] },
      mesh: mesh({ torus: { radius: 1.35, tube: 0.014 } }, { material: "trim" }),
    },
    title: {
      transform: { position: [0, -1.95, 0] },
      text: text("hello", {
        font: "space_grotesk",
        size: 0.62,
        material: "title",
        depth: 0.08,
        letter_spacing: -0.02,
        animate_in: { preset: "flip_in", start: -2.4, stagger: 0.07 },
      }),
    },
    kicker: {
      transform: { position: [0, -2.45, 0] },
      text: text("MOTION SDK  /  HELLO ORB", {
        font: "jetbrains_mono",
        size: 0.17,
        material: "kicker",
        letter_spacing: 0.22,
      }),
    },
  },
  timeline: {
    duration: 3,
    loop: "loop",
    tracks: {
      bob: track("orb", "position", [
        key(0, [0, 0.35, 0], "ease_in_out_sine"),
        key(1.5, [0, 0.75, 0], spring({ damping: 10 })),
        key(3, [0, 0.35, 0]),
      ]),
      spin: track("orb", "rotation", [key(0, [0, 0, 0], "linear"), key(3, [0, 360, 0])]),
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

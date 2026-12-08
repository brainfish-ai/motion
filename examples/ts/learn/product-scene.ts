/**
 * Learn: "Have an AI agent build a 3D product scene in TypeScript".
 * An earbuds case on a studio set: the lid opens on a hinge, the buds rise,
 * and a headline fades in. Every field is checked by tsc.
 *
 *   npx tsx examples/ts/learn/product-scene.ts > product.json
 *   motion-sdk render product.json -t 2.4 -o product.png
 */
import { defineScene, key, mesh, spring, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 2.3, 10], target: [0, 1, 0], fov: 30 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1b1d22", outer: "#050506" } } },
  post: { tone_mapping: "agx", bloom: 0.35, vignette: 0.3 },
  materials: {
    shell: { preset: "ceramic", color: "#d9d8d4" },
    bud: { preset: "glossy_plastic", color: "#eeeeec" },
    tip: { preset: "matte_clay", color: "#2a2c31" },
    led: { preset: "neon", color: "#7cf2c4", emissive_intensity: 2 },
    ink: { color: "#ededed", unlit: true },
    stage: { preset: "matte_clay", color: "#141518" },
  },
  nodes: {
    set: { transform: { position: [1.5, 0, 0], rotation: [0, -18, 0] } },
    stage: { parent: "set", mesh: mesh({ cylinder: { radius: 2.2, height: 0.12 } }, { material: "stage" }), transform: { position: [0, -0.06, 0] } },
    case: { parent: "set", transform: { position: [0, 0.45, 0] }, mesh: mesh({ rounded_box: { size: [2, 0.9, 1.1], radius: 0.22 } }, { material: "shell" }) },
    led: { parent: "case", transform: { position: [0, 0.05, 0.56] }, mesh: mesh({ sphere: { radius: 0.035 } }, { material: "led" }) },
    // The hinge sits on the back edge; the lid hangs off it, so rotating the hinge opens the lid.
    hinge: { parent: "set", transform: { position: [0, 0.9, -0.52] } },
    lid: { parent: "hinge", transform: { position: [0, 0.16, 0.52] }, mesh: mesh({ rounded_box: { size: [2, 0.36, 1.1], radius: 0.16 } }, { material: "shell" }) },
    bud_l: { parent: "set", transform: { position: [-0.42, 0.7, 0.05], rotation: [0, 0, 8] }, mesh: mesh({ capsule: { radius: 0.17, length: 0.42 } }, { material: "bud" }) },
    tip_l: { parent: "bud_l", transform: { position: [0, 0.33, 0.08] }, mesh: mesh({ sphere: { radius: 0.11 } }, { material: "tip" }) },
    bud_r: { parent: "set", transform: { position: [0.42, 0.7, 0.05], rotation: [0, 0, -8] }, mesh: mesh({ capsule: { radius: 0.17, length: 0.42 } }, { material: "bud" }) },
    tip_r: { parent: "bud_r", transform: { position: [0, 0.33, 0.08] }, mesh: mesh({ sphere: { radius: 0.11 } }, { material: "tip" }) },
    title: { transform: { position: [-4.3, 1.6, 0] }, text: text("Quiet,\non cue.", { size: 0.5, font: "display_black", align: "left", material: "ink" }) },
    sub: { transform: { position: [-4.3, 0.62, 0] }, text: text("Open the lid. They are already listening.", { size: 0.13, align: "left" }) },
  },
  timeline: {
    duration: 4,
    loop: "once",
    tracks: {
      open: track("hinge", "rotation", [key(0, [0, 0, 0]), key(0.4, [0, 0, 0], "ease_in_out_cubic"), key(1.4, [-105, 0, 0])]),
      rise_l: track("bud_l", "position", [key(0, [-0.42, 0.7, 0.05]), key(1.1, [-0.42, 0.7, 0.05], spring({ damping: 12 })), key(2.2, [-0.42, 1.8, 0.5])]),
      rise_r: track("bud_r", "position", [key(0, [0.42, 0.7, 0.05]), key(1.25, [0.42, 0.7, 0.05], spring({ damping: 12 })), key(2.35, [0.42, 1.8, 0.5])]),
      glow: track("led", "emissive_intensity", [key(0, 0.5), key(1.4, 4, "ease_out_cubic"), key(4, 2)]),
      headline: track("title", "opacity", [key(0, 0), key(1.6, 0), key(2.4, 1, "ease_out_cubic")]),
      caption: track("sub", "opacity", [key(0, 0), key(2.1, 0), key(2.9, 1, "ease_out_cubic")]),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;

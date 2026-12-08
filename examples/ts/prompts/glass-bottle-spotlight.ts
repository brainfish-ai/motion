/** Prompt: product / glass-bottle-spotlight. A clear bottle with amber liquid under one overhead spot, a cool rim tracing the glass, a slow push-in. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { accent, ink, label, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0.4, 2.0, 13], target: [0.4, 1.7, 0], fov: 28 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.05 } },
      top: { spot: { position: [1.4, 7, 1.5], target: [0.8, 1.2, 0], angle: 24, penumbra: 0.8, intensity: 80, color: "#fff2e4", cast_shadows: true } },
      rim: { directional: { direction: [-0.25, -0.2, 0.95], color: "#d6e0ff", intensity: 1.4 } },
    },
    shadows: { softness: 0.8 },
  },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.01, scatter: 0 }, reflections: "studio" },
  post: post({ vignette: 0.28 }),
  materials: {
    ...textMaterials,
    ...surfaces,
    glass: { preset: "glass", color: "#f4f1ea" },
    liquid: { color: "#9c5617", roughness: 0.12, emissive: "#6a3406", emissive_intensity: 0.18 },
    cap: { color: "#2a2a2b", roughness: 0.5, specular: 0.5 },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "s_floor" }), transform: { rotation: [-90, 0, 0] } },
    bottle: { transform: { position: [0.8, 0.02, 0] } },
    body: { parent: "bottle", transform: { position: [0, 1.1, 0] }, mesh: mesh({ cylinder: { radius: 0.55, height: 2.2 } }, { material: "glass" }) },
    liquid: { parent: "bottle", transform: { position: [0, 0.9, 0] }, mesh: mesh({ cylinder: { radius: 0.47, height: 1.6 } }, { material: "liquid" }) },
    neck: { parent: "bottle", transform: { position: [0, 2.45, 0] }, mesh: mesh({ cylinder: { radius: 0.18, height: 0.5 } }, { material: "glass" }) },
    cap: { parent: "bottle", transform: { position: [0, 2.9, 0] }, mesh: mesh({ cylinder: { radius: 0.24, height: 0.42 } }, { material: "cap" }) },
    tag: label("No. 04 / Eau de parfum", [-1.85, 4.55, 0], "t_accent", 0.11),
    name: { transform: { position: [-1.9, 3.95, 0] }, text: { content: "Ember", font: "display_black", size: 0.7, align: "left", letter_spacing: -0.04, material: "t_bone", animate_in: { preset: "fade_up", start: 0.6 } } },
    note: { transform: { position: [-1.88, 3.42, 0] }, text: { content: "Smoke, citrus, cedar.", font: "inter", size: 0.15, align: "left", material: "t_stone" } },
  },
  shots: [
    { name: "push", duration: 6, camera: { position: [0.4, 2.0, 13], target: [0.4, 1.7, 0], fov: 28 }, to: { position: [0.4, 1.95, 12.2], target: [0.4, 1.7, 0], fov: 28 }, easing: "ease_in_out_quart" },
  ],
  timeline: {
    duration: 6,
    loop: "once",
    tracks: { turn: track("bottle", "rotation", [key(0, [0, -20, 0], "ease_in_out_quart"), key(6, [0, 15, 0])]) },
  },
}));

export default scene;

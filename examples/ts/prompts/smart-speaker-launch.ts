/** Prompt: product / smart-speaker-launch. A fabric speaker in a bone studio, a warm-white light ring that breathes, the headline set flush left. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { bone, label, light, post, rule, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 3.6, 9.2], target: [0, 1.5, 0], fov: 30 },
  lighting: light(1.35),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.01, scatter: 0 }, reflections: "studio" },
  post: post(),
  materials: {
    ...textMaterials,
    ...surfaces,
    fabric: { preset: "velvet", color: "#5a5750", roughness: 0.95 },
    plate: { color: "#2c2c2e", roughness: 0.45, specular: 0.5 },
    ring: { color: "#ffe6c4", emissive: "#ffc98a", emissive_intensity: 0.6, roughness: 0.4 },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "s_cyc" }), transform: { rotation: [-90, 0, 0] } },
    speaker: { transform: { position: [2.5, 1.1, 0] }, mesh: mesh({ cylinder: { radius: 0.85, height: 2.2 } }, { material: "fabric" }) },
    top: { parent: "speaker", transform: { position: [0, 1.11, 0] }, mesh: mesh({ cylinder: { radius: 0.85, height: 0.04 } }, { material: "plate" }) },
    halo: { parent: "speaker", transform: { position: [0, 1.14, 0] }, mesh: mesh({ torus: { radius: 0.6, tube: 0.03 } }, { material: "ring" }) },
    tag: label("Model S / Home speaker", [-3.78, 3.3, 0], "t_ink", 0.12),
    index: label("01", [3.78, 3.3, 0], "t_stone", 0.12, "right"),
    headline: { transform: { position: [-3.8, 2.05, 0] }, text: { content: "Hear\neverything.", font: "display_black", size: 0.54, align: "left", letter_spacing: -0.04, material: "t_ink", animate_in: { preset: "fade_up", start: 0.5, stagger: 0.12 } } },
    rule: rule(-3.78, -0.9, 0.95, 0, "t_stone", 0.008),
    sub: { transform: { position: [-3.78, 0.7, 0] }, text: { content: "Room-filling sound. One light ring.", font: "inter", size: 0.15, align: "left", material: "t_stone", animate_in: { preset: "fade_up", start: 1.1 } } },
  },
  shots: [
    { name: "push", duration: 6, camera: { position: [0, 3.6, 9.2], target: [0, 1.5, 0], fov: 30 }, to: { position: [0.15, 3.5, 8.7], target: [0.1, 1.5, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      breathe: track("halo", "emissive_intensity", [key(0, 0.3, "ease_in_out_sine"), key(3, 1.4, "ease_in_out_sine"), key(6, 0.3)]),
      turn: track("speaker", "rotation", [key(0, [0, -20, 0], "ease_in_out_quart"), key(6, [0, 10, 0])]),
    },
  },
}));

export default scene;

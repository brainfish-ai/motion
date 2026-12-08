/** Prompt: slides / product-spec-slide. A two-column product slide: flush-left copy and spec rows on hairlines, one phone standing on a dark floor with a real shadow. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { ink, label, light, post, rule, surfaces, textMaterials, used } from "./_art.ts";

const L = -5.85;
const specs = [
  { label: "Battery", to: 38, suffix: " h" },
  { label: "Weight", to: 182, suffix: " g" },
  { label: "Finishes", to: 4, suffix: "" },
];
const nodes: Record<string, Node> = {
  floor: { transform: { position: [0, -2.6, 0], rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [80, 80] } }, { material: "floorMat" }) },
  eyebrow: label("Introducing", [L, 3.0, 0], "t_accent", 0.15),
  index: label("02 / Product", [5.85, 3.0, 0], "t_stone", 0.15, "right"),
  name: { transform: { position: [L, 1.85, 0] }, text: { content: "Halo One", font: "display_black", size: 1.05, align: "left", letter_spacing: -0.035, material: "t_bone", animate_in: { preset: "fade_up", start: 0.2 } } },
  pitch: { transform: { position: [L, 0.85, 0] }, text: { content: "A phone that disappears into your day.", font: "inter", size: 0.24, align: "left", max_width: 4.6, material: "t_stone", animate_in: { preset: "fade_up", start: 0.45 } } },
  phone: { transform: { position: [3.2, -0.25, 0], rotation: [0, -38, 0] } },
  body: { parent: "phone", mesh: mesh({ rounded_box: { size: [2.2, 4.5, 0.26], radius: 0.12 } }, { material: "shell" }) },
  glass: { parent: "phone", transform: { position: [0, 0, 0.132] }, mesh: mesh({ rounded_box: { size: [2.06, 4.36, 0.01], radius: 0.004 } }, { material: "glassBlack" }) },
  lens: { parent: "phone", transform: { position: [-0.6, 1.72, -0.15], rotation: [90, 0, 0] }, mesh: mesh({ cylinder: { radius: 0.2, height: 0.06 } }, { material: "glassBlack" }) },
  ring: { parent: "phone", transform: { position: [-0.6, 1.72, -0.185], rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius: 0.21, tube: 0.018 } }, { material: "shell" }) },
};
const tracks: Record<string, Track> = {};
specs.forEach((s, i) => {
  const y = -0.45 - i * 0.78;
  nodes[`r${i}`] = rule(L, L + 4.6, y + 0.42);
  nodes[`v${i}`] = { transform: { position: [L, y, 0] }, text: { content: `${s.to}${s.suffix}`, font: "inter_bold", size: 0.36, align: "left", letter_spacing: -0.02, material: "t_bone", dynamic: { counter: { from: 0, to: s.to, duration: 1.1, start: 0.9 + i * 0.2, suffix: s.suffix } } } };
  nodes[`l${i}`] = label(s.label, [L + 2.6, y - 0.02, 0], "t_stone", 0.14);
});
tracks.turn = track("phone", "rotation", [key(0, [0, -38, 0], "ease_in_out_quart"), key(6, [0, -14, 0])]);
tracks.settle = track("phone", "position", [key(0, [3.2, -0.05, 0], "ease_out_cubic"), key(1.4, [3.2, -0.25, 0])]);

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 0.4, 15], target: [0, 0.2, 0], fov: 28 },
  lighting: { ...light(), lights: { ...light().lights, pool: { spot: { position: [3.6, 7, -3], target: [3.4, -2.6, -1.6], angle: 22, penumbra: 0.9, intensity: 60, color: "#fff2e4" } } } },
  environment: { background: { solid: "#2a2b2e" }, fog: { color: "#2a2b2e", density: 0.01, scatter: 0 }, reflections: "studio" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, shell: { color: "#a39d92", metalness: 1, roughness: 0.32 }, glassBlack: { color: "#0b0c0e", roughness: 0.06, specular: 1, emissive: "#1c2230", emissive_intensity: 0.5 }, floorMat: { color: "#3a3b3e", roughness: 0.85, specular: 0.2 } },
  nodes,
  timeline: { duration: 6, loop: "once", tracks },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
}));

export default scene;

/**
 * The rainy night street again, with its architecture drawn as Gaussian
 * splats instead of meshes: the street, kerb, buildings, doorways, windows,
 * bench and lamp post are signed-distance shapes sampled into splats, with
 * the moonlight, the neon, the doorway glow and the street lamp baked into
 * their colours (soft shadows included). The woman and the parked sedan are
 * modelled meshes (`@motion-sdk/scene/kits`) that the splat pass samples too
 * (`splats.meshes`), so the same light falls on them. The driving wagon, the
 * rain, the neon letters and the lamp's light shaft stay meshes and
 * particles, and the whole frame still goes through `post.pixel_art`.
 *
 *   node examples/ts/rain-street-splats.ts > examples/rain-street-splats.json
 *
 * Splats are opt-in: render it with the CLI or the splat browser bundles.
 */
import { defineScene, type Color, type Node, type SplatShape, type Vec3 } from "@motion-sdk/scene";
import { partSplatMesh } from "@motion-sdk/scene/kits";
import street from "./rain-street.ts";
import { sedanKit, tip, woman, womanAt } from "./rain-street-cast.ts";

// What the splats replace: every static piece of the street's architecture.
const replaced = new Set([
  "road", "sidewalk", "curb", "building", "ground_floor", "ledge", "ledge2", "door_glow", "door_frame", "door2",
  "awning", "vent", "window", "window_frame", "upper_window", "upper_window2", "pipe", "block_left", "block_right",
  "bench", "planter", "lamp_pole", "lamp_arm", "sign_bracket",
]);
const nodes: Record<string, Node> = {};
for (const [id, node] of Object.entries(street.nodes ?? {})) {
  if (id.startsWith("woman_") || id.startsWith("sedan_") || id === "woman" || id === "sedan") continue;
  if (replaced.has(id) || id.startsWith("awning_rib") || id.startsWith("window_bar")) continue;
  nodes[id] = node;
}

const shapes: SplatShape[] = [];
const box = (size: Vec3, position: Vec3, color: Color, extra: Partial<SplatShape> = {}, round = 0) =>
  shapes.push({ shape: { box: { size, round } }, position, color, ...extra });
const hole = (size: Vec3, position: Vec3, color: Color, extra: Partial<SplatShape> = {}) =>
  shapes.push({ shape: { box: { size } }, position, color, subtract: true, ...extra });

// Ground: wet asphalt, a kerb painted red, and the pavement.
box([60, 0.2, 34], [0, -0.1, 6], "#3a3646", { noise: 0.35, noise_scale: 1.1, spacing: 0.16 });
box([60, 0.15, 3.2], [0, 0.075, -4.4], "#4e4a58", { noise: 0.3, noise_scale: 0.4, spacing: 0.12 });
box([60, 0.17, 0.16], [0, 0.085, -2.8], "#7a2236", { spacing: 0.08 });

// The building and its neighbours.
box([26, 13, 3], [0, 6.5, -7.5], "#40354c", { noise: 0.3, noise_scale: 0.8, spacing: 0.11 });
box([18, 4.2, 0.1], [5.0, 2.25, -5.95], "#7a7086", { noise: 0.3, noise_scale: 0.5, spacing: 0.09 });
box([26, 0.22, 0.35], [0, 4.45, -5.85], "#4a4054", { spacing: 0.07 });
box([26, 0.12, 0.25], [0, 8.6, -5.9], "#4a4054", { spacing: 0.07 });
box([10, 16, 4], [-9.0, 8, -8.0], "#1c1724", { noise: 0.3, spacing: 0.2 });
box([10, 15, 4], [17.8, 7.5, -7.3], "#1c1724", { noise: 0.3, spacing: 0.2 });
box([1.2, 0.7, 0.5], [-2.2, 5.6, -5.75], "#3a3644", { spacing: 0.07 });
shapes.push({ shape: { cylinder: { radius: 0.07, height: 12 } }, position: [-3.9, 6, -5.85], color: "#3a3644", spacing: 0.05 });

// Doorways, windows and the awning.
box([1.45, 2.5, 0.08], [-1.3, 1.4, -5.9], "#4a4054", { spacing: 0.06 });
box([1.2, 2.3, 0.06], [-1.3, 1.3, -5.88], "#3a1a6a", { emissive: true, spacing: 0.06 });
box([1.0, 2.2, 0.06], [-7.2, 1.25, -5.88], "#3a3644", { spacing: 0.06 });
box([3.6, 2.2, 0.05], [2.8, 2.4, -5.89], "#4a4054", { spacing: 0.06 });
hole([3.4, 2.0, 0.2], [2.8, 2.4, -5.9], "#0c0c14", { spacing: 0.07 });
for (let i = 1; i < 4; i++) box([0.05, 2.0, 0.08], [1.1 + i * 0.85, 2.4, -5.84], "#4a4054", { spacing: 0.05 });
hole([3.0, 1.6, 0.3], [4.0, 6.5, -5.9], "#0c0c14", { spacing: 0.08 });
hole([2.0, 1.4, 0.3], [-1.0, 6.7, -5.9], "#0c0c14", { spacing: 0.08 });
shapes.push({ shape: { box: { size: [3.1, 0.08, 1.7] } }, position: [-1.9, 3.35, -5.15], rotation: [14, 0, 0], color: "#2c3448", spacing: 0.07 });

// Street furniture: the bench, the planter and the lamp post.
box([2.0, 0.55, 0.9], [-2.75, 0.42, -4.9], "#706a74", { noise: 0.5, spacing: 0.06 });
box([0.9, 0.6, 0.6], [5.2, 0.45, -5.4], "#706a74", { noise: 0.5, spacing: 0.06 });
shapes.push({ shape: { cylinder: { radius: 0.08, height: 6.6 } }, position: [2.4, 3.3, -3.2], color: "#3a3644", spacing: 0.05 });
box([0.08, 0.08, 0.9], [2.4, 6.55, -2.8], "#3a3644", { spacing: 0.04 });
box([0.08, 0.08, 0.5], [0.25, 4.25, -5.65], "#3a3644", { spacing: 0.04 });

// The woman and the sedan, as sampled meshes. `smoke` was parented to the woman.
nodes.smoke = { ...nodes.smoke, parent: undefined, transform: { position: [womanAt[0] + tip[0], womanAt[1] + tip[1], womanAt[2] + tip[2]] } };
const person = partSplatMesh(
  woman.parts,
  {
    skin: { color: "#d8a088", noise: 0.12, noise_scale: 0.05 },
    hair: { color: "#1a1216" },
    top: { color: "#a8304a", noise: 0.15, noise_scale: 0.06 },
    bottom: { color: "#a8304a", noise: 0.15, noise_scale: 0.06 },
    shoes: { color: "#141014" },
    eye: { color: "#1a1210" },
    cigarette: { color: "#e8e4dc" },
    ember: { color: "#ff8a30", emissive: true },
  },
  { position: womanAt, spacing: 0.022 },
);
const parked = partSplatMesh(
  sedanKit.parts,
  {
    paint: { color: "#6a7080", noise: 0.08, noise_scale: 0.4 },
    glass: { color: "#14141c" },
    trim: { color: "#26262c" },
    chrome: { color: "#9a9aa4" },
    tyre: { color: "#0d0d10" },
    rim: { color: "#8a8e98" },
    headlight: { color: "#9a9aa4" },
    taillight: { color: "#5a1018" },
    plate: { color: "#a8a8a0" },
    underbody: { color: "#08080a" },
  },
  { position: [0.3, 0, -1.75], rotation: [0, 90, 0], spacing: 0.032 },
);

nodes.street_splats = {
  splats: {
    spacing: 0.1,
    falloff: 0,
    shapes,
    meshes: [person, parked],
    light: {
      sun_direction: [-0.35, 0.8, 0.5],
      sun_color: "#7a86d8",
      sun_intensity: 0.3,
      sky: "#1c1a34",
      ground: "#100c18",
      shadows: true,
      lamps: [
        { position: [2.4, 6.3, -2.4], color: "#ffb35c", intensity: 16, radius: 7.5 },
        { position: [0.25, 3.3, -4.9], color: "#ff3ccf", intensity: 5, radius: 6 },
        // The neon's reflection in the wet road.
        { position: [0.3, 0.8, -1.0], color: "#ff3ccf", intensity: 3, radius: 3.5 },
        { position: [-1.3, 1.6, -5.5], color: "#8a5cff", intensity: 2.5, radius: 4 },
        { position: [-2.2, 3.0, -4.9], color: "#d8ccf0", intensity: 2.2, radius: 5 },
      ],
    },
  },
};

// Keep only the materials the remaining meshes still use.
const used = new Set<string>();
for (const n of Object.values(nodes)) {
  const material = n.mesh?.material ?? n.text?.material;
  if (material) used.add(material);
}
const materials = Object.fromEntries(Object.entries(street.materials ?? {}).filter(([id]) => used.has(id)));

const scene = defineScene({
  ...street,
  materials,
  meta: {
    title: "Rainy night street (Gaussian splats)",
    description: "The rainy street with its architecture drawn as Gaussian splats, light baked in, and the pixel-art pass on top.",
  },
  nodes,
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

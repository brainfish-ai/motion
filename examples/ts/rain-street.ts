/**
 * Rainy night street: a stylised pixel-art diorama. A wet street at night,
 * a neon sign over a doorway, a woman smoking on a bench, a parked sedan, a
 * wagon that drives past through the rain, and one slow camera move.
 *
 *   node examples/ts/rain-street.ts > examples/benchmarks/rain-street.json
 *
 * The look comes from `post.pixel_art`: the scene is drawn at 400x400 (with
 * a 2x2 vote per art pixel), snapped to `duskPalette` with an ordered dither
 * and shown as crisp squares on the 800x800 frame.
 */
import { defineScene, duskPalette, mesh, pixelArt, type Material, type Node, type Vec3 } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};
const add = (id: string, n: Node) => (nodes[id] = n);
const box = (id: string, size: Vec3, position: Vec3, material: string, extra: Partial<Node> = {}) =>
  add(id, { mesh: mesh({ box: { size } }, { material }), transform: { position }, ...extra });

// ---- Street ----
add("road", {
  mesh: mesh({ plane: { size: [80, 60] } }, { material: "wet_road", cast_shadows: false }),
  transform: { rotation: [-90, 0, 0] },
});
box("sidewalk", [60, 0.15, 3.2], [0, 0.075, -4.4], "sidewalk");
box("curb", [60, 0.17, 0.16], [0, 0.085, -2.8], "curb_paint");

// ---- Building ----
box("building", [26, 13, 3], [0, 6.5, -7.5], "wall_upper");
box("ground_floor", [18, 4.2, 0.1], [5.0, 2.25, -5.95], "wall_lower");
box("ledge", [26, 0.22, 0.35], [0, 4.45, -5.85], "trim");
box("ledge2", [26, 0.12, 0.25], [0, 8.6, -5.9], "trim");
box("door_glow", [1.2, 2.3, 0.06], [-1.3, 1.3, -5.88], "door_purple");
box("door_frame", [1.45, 2.5, 0.08], [-1.3, 1.4, -5.9], "trim");
box("door2", [1.0, 2.2, 0.06], [-7.2, 1.25, -5.88], "metal_door");
box("awning", [3.1, 0.08, 1.7], [-1.9, 3.35, -5.15], "awning", { transform: { position: [-1.9, 3.35, -5.15], rotation: [14, 0, 0] } });
for (let i = 0; i < 8; i++) box(`awning_rib${i}`, [0.04, 0.05, 1.7], [-5.7 + i * 0.375, 3.4, -5.13], "awning_rib", { transform: { position: [-3.27 + i * 0.39, 3.41, -5.13], rotation: [14, 0, 0] } });
box("window", [3.4, 2.0, 0.06], [2.8, 2.4, -5.87], "dark_glass");
box("window_frame", [3.6, 2.2, 0.05], [2.8, 2.4, -5.89], "trim");
for (let i = 1; i < 4; i++) box(`window_bar${i}`, [0.05, 2.0, 0.08], [1.1 + i * 0.85, 2.4, -5.84], "trim");
box("vent", [1.2, 0.7, 0.5], [-2.2, 5.6, -5.75], "metal_door");
box("upper_window", [3.0, 1.6, 0.06], [4.0, 6.5, -5.95], "dark_glass");
box("upper_window2", [2.0, 1.4, 0.06], [-1.0, 6.7, -5.95], "dark_glass");
add("pipe", { mesh: mesh({ cylinder: { radius: 0.07, height: 12, segments: 8 } }, { material: "metal_door" }), transform: { position: [-3.9, 6, -5.85] } });
// Darker neighbouring blocks either side.
box("block_left", [10, 16, 4], [-9.0, 8, -8.0], "wall_dark");
box("block_right", [10, 15, 4], [17.8, 7.5, -7.3], "wall_dark");

// ---- Neon sign ----
box("sign", [0.6, 1.7, 0.14], [0.25, 3.35, -5.4], "sign_box");
box("sign_bracket", [0.08, 0.08, 0.5], [0.25, 4.25, -5.65], "metal_door");
for (const [i, ch] of [..."BAR"].entries())
  add(`sign_${i}`, {
    text: { content: ch, size: 0.42, material: "neon_pink", align: "center" },
    transform: { position: [0.25, 3.85 - i * 0.5, -5.32] },
  });
box("sign_tube", [0.04, 1.55, 0.04], [-0.01, 3.35, -5.32], "neon_pink");
box("sign_tube2", [0.04, 1.55, 0.04], [0.51, 3.35, -5.32], "neon_pink");

// ---- Street lamp ----
add("lamp_pole", { mesh: mesh({ cylinder: { radius: 0.08, height: 6.6, segments: 8 } }, { material: "metal_door" }), transform: { position: [2.4, 3.3, -3.2] } });
box("lamp_arm", [0.08, 0.08, 0.9], [2.4, 6.55, -2.8], "metal_door");
box("lamp_head", [0.4, 0.12, 0.5], [2.4, 6.48, -2.4], "lamp_warm");
add("lamp_shaft", { mesh: mesh({ cone: { radius: 0.75, height: 6.3, segments: 24 } }, { material: "shaft", cast_shadows: false }), transform: { position: [2.35, 3.2, -2.3], rotation: [180, 0, 0] } });

// ---- Bench, bag, clutter ----
box("bench", [2.0, 0.55, 0.9], [-2.75, 0.42, -4.9], "concrete");
box("bag", [0.45, 0.3, 0.25], [-3.35, 0.85, -4.95], "bag");
box("cardboard", [0.7, 0.18, 0.55], [-4.6, 0.24, -3.6], "cardboard", { transform: { position: [-4.6, 0.24, -3.6], rotation: [0, 25, 0] } });
box("bottle", [0.07, 0.25, 0.07], [-3.9, 0.28, -3.3], "glass_green");
box("planter", [0.9, 0.6, 0.6], [5.2, 0.45, -5.4], "concrete");
add("plant", { mesh: mesh({ icosahedron: { radius: 0.55, detail: 1 } }, { material: "leaves" }), transform: { position: [5.2, 1.15, -5.4] } });

// ---- The woman on the bench (faces +z, toward the street) ----
const W: Vec3 = [-2.2, 0.7, -4.75];
const at = (x: number, y: number, z: number): Vec3 => [W[0] + x, W[1] + y, W[2] + z];
add("woman_torso", { mesh: mesh({ capsule: { radius: 0.15, length: 0.36 } }, { material: "dress" }), transform: { position: at(0, 0.42, 0), rotation: [-8, 0, 0] } });
add("woman_head", { mesh: mesh({ sphere: { radius: 0.11 } }, { material: "skin" }), transform: { position: at(0, 0.86, 0.02) } });
add("woman_hair", { mesh: mesh({ sphere: { radius: 0.125 } }, { material: "hair" }), transform: { position: at(0, 0.89, -0.03), scale: [1, 1.05, 1] } });
add("woman_bun", { mesh: mesh({ sphere: { radius: 0.06 } }, { material: "hair" }), transform: { position: at(0, 0.97, -0.13) } });
for (const s of [-1, 1]) {
  add(`woman_thigh${s}`, { mesh: mesh({ capsule: { radius: 0.075, length: 0.34 } }, { material: "skin" }), transform: { position: at(0.08 * s, 0.1, 0.22), rotation: [90, 0, 0] } });
  add(`woman_shin${s}`, { mesh: mesh({ capsule: { radius: 0.06, length: 0.36 } }, { material: "skin" }), transform: { position: at(0.09 * s, -0.17, 0.42), rotation: [-10, 0, 0] } });
  add(`woman_boot${s}`, { mesh: mesh({ box: { size: [0.11, 0.1, 0.22] } }, { material: "boots" }), transform: { position: at(0.09 * s, -0.43, 0.47) } });
}
add("woman_arm_l", { mesh: mesh({ capsule: { radius: 0.05, length: 0.4 } }, { material: "skin" }), transform: { position: at(-0.2, 0.38, 0.06), rotation: [-20, 0, 8] } });
add("woman_arm_r", { mesh: mesh({ capsule: { radius: 0.05, length: 0.3 } }, { material: "skin" }), transform: { position: at(0.17, 0.6, 0.12), rotation: [-60, 0, -25] } });
add("cigarette", { mesh: mesh({ sphere: { radius: 0.025 } }, { material: "ember" }), transform: { position: at(0.13, 0.78, 0.2) } });
add("smoke", {
  transform: { position: at(0.13, 0.82, 0.2) },
  particles: { preset: "smoke", count: 60, lifetime: 3, speed: 0.25, direction: [0.3, 1, 0.4], spread: 20, size: 0.06, grow: 0.5, colors: ["#c8c0d855", "#a8a0c000"] },
});

// ---- Cars (built facing -z; wheels radius 0.32) ----
function car(id: string, paint: string, wagon: boolean, lightsOn: boolean, transform: Node["transform"], extra: Partial<Node> = {}) {
  add(id, { transform, ...extra });
  const part = (pid: string, size: Vec3, position: Vec3, material: string) =>
    add(`${id}_${pid}`, { parent: id, mesh: mesh({ box: { size } }, { material }), transform: { position } });
  const tilt = (pid: string, size: Vec3, position: Vec3, rx: number, material: string) =>
    add(`${id}_${pid}`, { parent: id, mesh: mesh({ box: { size } }, { material }), transform: { position, rotation: [rx, 0, 0] } });
  part("body", [1.7, 0.58, 4.5], [0, 0.66, 0], paint);
  part("skirt", [1.74, 0.1, 4.3], [0, 0.42, 0], "trim_car");
  part("bumper_f", [1.7, 0.18, 0.14], [0, 0.5, -2.28], "trim_car");
  part("bumper_r", [1.7, 0.18, 0.14], [0, 0.5, 2.28], "trim_car");
  const cabinLen = wagon ? 2.5 : 1.45;
  const cabinZ = wagon ? 0.75 : 0.35;
  part("cabin", [1.46, 0.5, cabinLen], [0, 1.2, cabinZ], "car_glass");
  part("roof", [1.42, 0.06, cabinLen + 0.1], [0, 1.47, cabinZ], paint);
  tilt("windshield", [1.46, 0.05, 0.8], [0, 1.18, cabinZ - cabinLen / 2 - 0.3], -38, "car_glass");
  if (wagon) part("tailgate", [1.46, 0.5, 0.05], [0, 1.2, cabinZ + cabinLen / 2], "car_glass");
  else tilt("rear_glass", [1.46, 0.05, 0.8], [0, 1.18, cabinZ + cabinLen / 2 + 0.3], 38, "car_glass");
  part("pillar", [1.48, 0.48, 0.08], [0, 1.2, cabinZ], paint);
  for (const s of [-1, 1]) {
    part(`head${s}`, [0.42, 0.13, 0.05], [0.55 * s, 0.74, -2.26], lightsOn ? "headlight" : "headlight_off");
    part(`tail${s}`, [0.4, 0.13, 0.05], [0.55 * s, 0.76, 2.26], lightsOn ? "taillight" : "taillight_off");
    for (const z of [-1.45, 1.4])
      add(`${id}_wheel${s}${z}`, {
        parent: id,
        mesh: mesh({ cylinder: { radius: 0.32, height: 0.22, segments: 14 } }, { material: "tyre" }),
        transform: { position: [0.78 * s, 0.32, z], rotation: [0, 0, 90] },
      });
  }
}
car("sedan", "car_silver", false, false, { position: [0.3, 0, -1.75], rotation: [0, 90, 0] });
car("wagon", "car_green", true, true, {}, { follow: { path: "lane", speed: 5.5, start: 3.4, end: "hold", orient: true } });
add("wagon_spray_l", {
  parent: "wagon",
  transform: { position: [-0.8, 0.1, 1.5] },
  particles: { preset: "spray", count: 220, lifetime: 0.7, speed: 1.8, direction: [-0.6, 0.7, 1], spread: 30, size: 0.08, grow: 0.5, trail: true, colors: ["#d8d0e8aa", "#a090b000"] },
});
add("wagon_spray_r", {
  parent: "wagon",
  transform: { position: [0.8, 0.1, 1.5] },
  particles: { preset: "spray", count: 220, lifetime: 0.7, speed: 1.8, direction: [0.6, 0.7, 1], spread: 30, size: 0.08, grow: 0.5, trail: true, colors: ["#d8d0e8aa", "#a090b000"] },
});

// ---- Rain and splashes ----
add("rain", {
  transform: { position: [0, 12, -1] },
  particles: {
    preset: "snow", count: 12000, emitter: { box: { size: [30, 0.5, 24] } }, direction: [0.04, -1, 0], spread: 1,
    speed: 17, lifetime: 0.72, gravity: [0, 0, 0], drag: 0, size: 0.009, grow: 0.009, stretch: 0.014,
    colors: ["#b0aac4aa", "#b0aac4aa"], glow: 1,
  },
});
add("splashes", {
  transform: { position: [0, 0.03, 0] },
  particles: {
    preset: "spray", count: 700, emitter: { box: { size: [26, 0.02, 16] } }, direction: [0, 1, 0], spread: 45,
    speed: 0.9, lifetime: 0.22, gravity: [0, -9, 0], size: 0.025, grow: 0.01, colors: ["#c8c0e0aa", "#c8c0e000"],
  },
});

const m = (x: Material) => x;
const scene = defineScene({
  version: "0.1",
  meta: { title: "Rainy night street (pixel diorama)", description: "A wet street at night under a neon sign: rain, puddle reflections, a passing car and a slow camera move, drawn low-res with dithered colour." },
  seed: 7,
  canvas: { width: 800, height: 800, fps: 30 },
  timeline: { duration: 25 },
  shots: [
    {
      name: "drift", duration: 25, easing: "ease_in_out_sine",
      camera: { position: [-10.0, 12.2, 7.5], target: [-1.06, 0.92, -2.85], fov: 36 },
      to: { position: [-0.9, 6.1, 20.9], target: [-0.9, 0.8, -3.65], fov: 24.4 },
    },
  ],
  paths: { lane: { polyline: { points: [[26, 0, 1.6], [-30, 0, 1.6]] } } },
  lighting: {
    rig: "moonlight", rig_intensity: 0.3,
    lights: {
      fill: { ambient: { color: "#34304a", intensity: 0.4 } },
      neon: { point: { position: [0.25, 3.3, -4.9], color: "#ff3ccf", intensity: 3 } },
      door: { point: { position: [-1.3, 1.6, -5.5], color: "#8a5cff", intensity: 1.2 } },
      porch: { point: { position: [-2.2, 3.0, -4.9], color: "#d8ccf0", intensity: 1.6 } },
      lamp: { spot: { position: [2.4, 6.35, -2.4], target: [2.3, 0, -2.2], angle: 11, penumbra: 0.3, color: "#ffb35c", intensity: 55 } },
      head_l: { spot: { parent: "wagon", position: [-0.6, 0.7, -2.3], target: [-1.2, 0, -14], angle: 22, color: "#fff0d0", intensity: 45 } },
      head_r: { spot: { parent: "wagon", position: [0.6, 0.7, -2.3], target: [1.2, 0, -14], angle: 22, color: "#fff0d0", intensity: 45 } },
    },
  },
  environment: {
    background: { solid: "#0a0710" },
    fog: { color: "#0e0b14", density: 0.018, scatter: 0.3 },
    reflections: "night",
  },
  post: {
    bloom: 0.6, bloom_radius: 0.6, mist: 0.12, vignette: 0.4, grain: 0.05, tone_mapping: "agx", exposure: -0.4,
    grade: { contrast: 1.1, saturation: 0.6, temperature: 0.05, shadows: "#100c18", highlights: "#ffe0e8", split: 0.3 },
    pixel_art: pixelArt({ size: 2, palette: [...duskPalette], dither: 0.45 }),
  },
  materials: {
    wet_road: m({ color: "#24222c", roughness: 0.4, surface: { pattern: "noise", color: "#0a090e", scale: 1.1 }, water: { waves: 0.18, scale: 0.4, speed: 0.3, reflect: 0.7 } }),
    sidewalk: m({ color: "#47444e", roughness: 0.45, surface: { pattern: "noise", color: "#2a2633", scale: 0.4 } }),
    curb_paint: m({ color: "#7a2236", roughness: 0.5 }),
    wall_upper: m({ color: "#2a2332", roughness: 0.9, surface: { pattern: "stucco", color: "#2e2638", scale: 0.6 } }),
    wall_lower: m({ color: "#7a7086", roughness: 0.85, surface: { pattern: "stucco", color: "#594c63", scale: 0.4 } }),
    wall_dark: m({ color: "#16121c", roughness: 0.95 }),
    trim: m({ color: "#4a4054", roughness: 0.7 }),
    door_purple: m({ color: "#3a1a6a", emissive: "#5a24a8", emissive_intensity: 0.8 }),
    metal_door: m({ color: "#3a3644", roughness: 0.5, metalness: 0.4 }),
    awning: m({ color: "#2c3448", roughness: 0.6, metalness: 0.3 }),
    awning_rib: m({ color: "#404a62", roughness: 0.5, metalness: 0.3 }),
    dark_glass: m({ color: "#141420", roughness: 0.15, metalness: 0.6 }),
    sign_box: m({ color: "#2a1024", roughness: 0.5, emissive: "#ff2fb0", emissive_intensity: 0.6 }),
    neon_pink: m({ color: "#ff5ad8", emissive: "#ff3ccf", emissive_intensity: 3.5, unlit: true }),
    lamp_warm: m({ color: "#ffd090", emissive: "#ffb35c", emissive_intensity: 6, unlit: true }),
    concrete: m({ color: "#706a74", roughness: 0.8, surface: { pattern: "noise", color: "#56505a", scale: 0.3 } }),
    bag: m({ color: "#6a4a2a", roughness: 0.7 }),
    cardboard: m({ color: "#5a4632", roughness: 0.9 }),
    glass_green: m({ color: "#2a5a3a", roughness: 0.2 }),
    leaves: m({ color: "#1e3424", roughness: 0.9, shading: "flat" }),
    dress: m({ color: "#a8304a", roughness: 0.6 }),
    skin: m({ color: "#d8a088", roughness: 0.7 }),
    hair: m({ color: "#1a1216", roughness: 0.6 }),
    boots: m({ color: "#141014", roughness: 0.5 }),
    ember: m({ color: "#ff8a30", emissive: "#ff7020", emissive_intensity: 6, unlit: true }),
    car_silver: m({ color: "#6a7080", roughness: 0.42, metalness: 0.3, clearcoat: 0.3 }),
    car_green: m({ color: "#2e3e3a", roughness: 0.42, metalness: 0.3, clearcoat: 0.3 }),
    car_glass: m({ color: "#14141c", roughness: 0.25, metalness: 0.3 }),
    trim_car: m({ color: "#26262c", roughness: 0.5 }),
    tyre: m({ color: "#0d0d10", roughness: 0.8 }),
    headlight_off: m({ color: "#9a9aa4", roughness: 0.2, metalness: 0.4 }),
    taillight_off: m({ color: "#5a1018", roughness: 0.3 }),
    shaft: m({ color: "#3a2410", unlit: true, opacity: 0.35, blend: "add" }),
    headlight: m({ color: "#fff4dc", emissive: "#fff0d0", emissive_intensity: 6, unlit: true }),
    taillight: m({ color: "#ff2030", emissive: "#ff2030", emissive_intensity: 3, unlit: true }),
  },
  nodes,
  exports: { square: { preset: "x_1x1", fps: 30, duration: 25, seamless_loop: false } },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

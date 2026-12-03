/**
 * HAND-AUTHORED scene. This file was written by a person (with an AI assistant)
 * in an editor. It is NOT output of the Motion scene model, and it was not
 * generated or repaired by any model loop.
 *
 * An original, unbranded two-stage orbital booster on a launch pad at dusk:
 * about 70 m tall and 3.7 m wide, nine engines, grid fins, folded landing legs,
 * a steel lattice service tower with a crew-access arm, and a concrete pad
 * with a flame trench. It carries no names, logos, flags or decals.
 *
 * Units are metres, Y is up. The rocket stands at the origin on the pad (y = 0).
 * The timeline is a 7 s lift-off: ignition, a short hold, then the stack
 * climbs while the camera orbits the pad and pulls back.
 *
 *   node examples/ts/orbital-booster.ts
 */
import { defineScene, key, track, type Color, type Material, type Node, type Vec3 } from "@motion-sdk/scene";

const R = 1.83; // stage radius (3.66 m diameter)
const D2R = Math.PI / 180;
const nodes: Record<string, Node> = {};

const box = (size: Vec3, material: string, extra: Partial<Node> = {}, shadows = true): Node["mesh"] =>
  ({ geometry: { box: { size } }, material, cast_shadows: shadows, receive_shadows: true, ...(extra as object) }) as Node["mesh"];

function add(id: string, parent: string | null, position: Vec3, mesh: Node["mesh"], rotation?: Vec3, scale?: Vec3): void {
  const transform: { position: Vec3; rotation?: Vec3; scale?: Vec3 } = { position };
  if (rotation) transform.rotation = rotation;
  if (scale) transform.scale = scale;
  const n: Node = { transform, mesh };
  if (parent) n.parent = parent;
  nodes[id] = n;
}
function group(id: string, parent: string | null, position: Vec3, rotation?: Vec3): void {
  const transform: { position: Vec3; rotation?: Vec3 } = { position };
  if (rotation) transform.rotation = rotation;
  const n: Node = { transform };
  if (parent) n.parent = parent;
  nodes[id] = n;
}
const cyl = (h: number, r: number, material: string, seg = 64, shadows = true): Node["mesh"] =>
  ({ geometry: { cylinder: { height: h, radius: r, segments: seg } }, material, cast_shadows: shadows, receive_shadows: true }) as Node["mesh"];
const cone = (h: number, r: number, material: string, seg = 32, shadows = true): Node["mesh"] =>
  ({ geometry: { cone: { height: h, radius: r, segments: seg } }, material, cast_shadows: shadows, receive_shadows: true }) as Node["mesh"];

// ------------------------------------------------------------------ materials
const materials: Record<string, Material> = {
  ground: { color: "#3b3628", roughness: 1, metalness: 0 },
  concrete: { color: "#938f80", roughness: 1, metalness: 0 },
  scorch: { color: "#37312b", roughness: 1, metalness: 0 },
  white: { color: "#f4f4f1", roughness: 0.42, metalness: 0.05 },
  black: { color: "#101113", roughness: 0.5, metalness: 0.15 },
  carbon: { color: "#16171a", roughness: 0.38, metalness: 0.3 },
  titanium: { color: "#8b8d92", roughness: 0.45, metalness: 0.85 },
  bell: { color: "#2b2b30", roughness: 0.35, metalness: 0.85 },
  hot: { color: "#5a4a40", roughness: 0.5, metalness: 0.7 },
  steel: { color: "#8a8d91", roughness: 0.55, metalness: 0.7 },
  steel_dark: { color: "#55585c", roughness: 0.6, metalness: 0.7 },
  arm_white: { color: "#d9dbdc", roughness: 0.6, metalness: 0.1 },
  glass_dark: { color: "#0d1520", roughness: 0.15, metalness: 0.5 },
  beacon: { color: "#ff3322", emissive: "#ff2a1a", emissive_intensity: 6, unlit: true },
  lamp: { color: "#ffd9a0", emissive: "#ffc477", emissive_intensity: 4, unlit: true },
  plume_core: { color: "#fff1c8", emissive: "#ffd48a", emissive_intensity: 5, unlit: true, blend: "add", opacity: 0.85 },
  plume_hot: { color: "#ffffff", emissive: "#fff6dd", emissive_intensity: 7, unlit: true, blend: "add", opacity: 0.9 },
  plume_outer: { color: "#ff8a2a", emissive: "#ff7418", emissive_intensity: 3, unlit: true, blend: "add", opacity: 0.35 },
};
// soot gradient on the base of the first stage
const sootSteps: Array<[number, number, Color]> = [];
{
  // twelve thin bands fading from sooty grey at the engines to clean white
  const from = [0x3c, 0x39, 0x35], to = [0xea, 0xea, 0xe6];
  let yy = 2.7;
  for (let i = 0; i < 12; i++) {
    const f = Math.pow(i / 11, 0.8), h = 0.9 + i * 0.32;
    const c = "#" + from.map((a, k) => Math.round(a + (to[k] - a) * f).toString(16).padStart(2, "0")).join("");
    sootSteps.push([yy, h, c as Color]);
    yy += h;
  }
}
sootSteps.forEach(([, , c], i) => { materials[`soot${i}`] = { color: c, roughness: 0.6, metalness: 0.05 }; });

// ------------------------------------------------------------------ ground, pad, flame trench
add("ground", null, [0, -0.06, 0], { geometry: { plane: { size: [4000, 4000] } }, material: "ground", cast_shadows: false, receive_shadows: true }, [-90, 0, 0]);
const PAD = 70, TW = 3.5, TZ0 = -12, TZ1 = PAD, TD = 5;
add("pad_left", null, [-(PAD + TW) / 2, -TD / 2, 0], box([PAD - TW, TD, PAD * 2], "concrete"));
add("pad_right", null, [(PAD + TW) / 2, -TD / 2, 0], box([PAD - TW, TD, PAD * 2], "concrete"));
add("pad_back", null, [0, -TD / 2, (-PAD + TZ0) / 2], box([TW * 2, TD, TZ0 + PAD], "concrete"));
add("trench_floor", null, [0, -TD + 0.02, (TZ0 + TZ1) / 2], box([TW * 2, 0.1, TZ1 - TZ0], "scorch", {}, false));
add("trench_end_deflector", null, [0, -TD / 2 + 0.2, TZ0 + 0.5], box([TW * 2, TD - 0.4, 0.8], "scorch", {}, false));
// launch mount: a steel ring table over the trench with a hole for the engines
const MT = 1.5;
add("mount_front", null, [0, MT / 2, 3.8], box([10, MT, 2.4], "steel_dark"));
add("mount_back", null, [0, MT / 2, -3.8], box([10, MT, 2.4], "steel_dark"));
add("mount_left", null, [-3.8, MT / 2, 0], box([2.4, MT, 5.2], "steel_dark"));
add("mount_right", null, [3.8, MT / 2, 0], box([2.4, MT, 5.2], "steel_dark"));
for (let i = 0; i < 4; i++) {
  const a = (45 + 90 * i) * D2R;
  add(`holddown${i}`, null, [Math.cos(a) * 2.35, MT + 0.35, Math.sin(a) * 2.35], box([0.7, 0.7, 0.7], "titanium"));
}
// water-deluge tank and lightning masts
add("tank_leg0", null, [-42, 5, -24], cyl(10, 0.35, "steel", 12));
add("tank_leg1", null, [-48, 5, -24], cyl(10, 0.35, "steel", 12));
add("tank_leg2", null, [-42, 5, -30], cyl(10, 0.35, "steel", 12));
add("tank_leg3", null, [-48, 5, -30], cyl(10, 0.35, "steel", 12));
add("tank", null, [-45, 14, -27], { geometry: { sphere: { radius: 6, segments: 48 } }, material: "arm_white", cast_shadows: true, receive_shadows: true });
for (const [i, x, z] of [[0, -38, 40], [1, 48, 40], [2, 48, -45]] as const) {
  add(`mast${i}`, null, [x, 35, z], cyl(70, 0.25, "steel", 8));
  add(`mast${i}_tip`, null, [x, 70.5, z], { geometry: { sphere: { radius: 0.6, segments: 12 } }, material: "beacon", cast_shadows: false });
}
for (const [i, x, z] of [[0, -16, 30], [1, 16, 30], [2, -16, -30]] as const) {
  add(`flood${i}_pole`, null, [x, 9, z], cyl(18, 0.2, "steel_dark", 8));
  add(`flood${i}`, null, [x, 18.2, z], box([1.0, 0.35, 0.2], "lamp", {}, false));
}

// ------------------------------------------------------------------ the booster
group("stack", null, [0, 0, 0]);
// nine engines: eight around one, bells open downward under the octaweb skirt
const BELL_BASE = 0.3, BELL_H = 1.2, BELL_R = 0.44;
const engineXZ: Array<[number, number]> = [[0, 0]];
for (let i = 0; i < 8; i++) { const a = i * 45 * D2R; engineXZ.push([Math.cos(a) * 1.18, Math.sin(a) * 1.18]); }
engineXZ.forEach(([x, z], i) => {
  add(`bell${i}`, "stack", [x, BELL_BASE + BELL_H / 2, z], cone(BELL_H, BELL_R, "bell", 28));
  add(`bell${i}_rim`, "stack", [x, BELL_BASE + 0.04, z], { geometry: { torus: { radius: BELL_R - 0.02, tube: 0.035 } }, material: "hot", cast_shadows: false });
});
add("skirt", "stack", [0, 2.1, 0], cyl(1.2, R, "carbon", 64));
add("skirt_base", "stack", [0, 1.55, 0], cyl(0.1, R + 0.04, "titanium", 64));
// first stage: soot gradient at the base, then clean white tank
let y = 2.7;
for (let i = 0; i < sootSteps.length; i++) {
  const h = sootSteps[i][1];
  add(`stage1_soot${i}`, "stack", [0, y + h / 2, 0], cyl(h, R, `soot${i}`, 64));
  y += h;
}
const STAGE1_TOP = 40.7;
add("stage1_body", "stack", [0, (y + STAGE1_TOP) / 2, 0], cyl(STAGE1_TOP - y, R, "white", 64));
for (const wy of [20.5, 26.8, 33.2, 38.6]) add(`stage1_weld${wy}`, "stack", [0, wy, 0], cyl(0.08, R + 0.012, "arm_white", 64, false));
// interstage (black), then grid fins on it
const INTER_TOP = 45.6;
add("interstage", "stack", [0, (STAGE1_TOP + INTER_TOP) / 2, 0], cyl(INTER_TOP - STAGE1_TOP, R + 0.01, "black", 64));
add("interstage_ring", "stack", [0, STAGE1_TOP + 0.04, 0], cyl(0.1, R + 0.03, "titanium", 64, false));
add("interstage_ring2", "stack", [0, INTER_TOP - 0.04, 0], cyl(0.1, R + 0.03, "titanium", 64, false));
// four grid fins, stowed flat against the body just under the top of the first stage
for (let f = 0; f < 4; f++) {
  const az = f * 90;
  const gid = `fin${f}`;
  group(gid, "stack", [0, 0, 0], [0, az, 0]);
  const FY = 43.1, FW = 1.7, FH = 1.5, FX = R + 0.22;
  add(`${gid}_top`, gid, [FX, FY + FH / 2, 0], box([0.16, 0.08, FW], "titanium"));
  add(`${gid}_bot`, gid, [FX, FY - FH / 2, 0], box([0.16, 0.08, FW], "titanium"));
  for (const s of [-1, 1]) add(`${gid}_side${s}`, gid, [FX, FY, s * FW / 2], box([0.16, FH, 0.08], "titanium"));
  for (let k = 1; k < 6; k++) add(`${gid}_v${k}`, gid, [FX, FY, -FW / 2 + (k * FW) / 6], box([0.14, FH, 0.035], "titanium"));
  for (let k = 1; k < 5; k++) add(`${gid}_h${k}`, gid, [FX, FY - FH / 2 + (k * FH) / 5, 0], box([0.14, 0.035, FW], "titanium"));
  add(`${gid}_hinge`, gid, [R + 0.08, FY, 0], box([0.2, 0.3, 0.5], "carbon"));
}
// four landing legs folded flat against the base (between the grid-fin azimuths)
for (let l = 0; l < 4; l++) {
  const az = 45 + l * 90;
  const gid = `leg${l}`;
  group(gid, "stack", [0, 0, 0], [0, az, 0]);
  add(`${gid}_lower`, gid, [R + 0.16, 6.2, 0], box([0.28, 7.0, 0.62], "carbon"));
  add(`${gid}_upper`, gid, [R + 0.2, 11.2, 0], box([0.34, 3.4, 1.0], "white"));
  add(`${gid}_brace`, gid, [R + 0.1, 8.7, 0], box([0.2, 2.2, 1.2], "carbon"));
  add(`${gid}_foot`, gid, [R + 0.28, 2.95, 0], box([0.5, 0.5, 0.9], "titanium"));
  add(`${gid}_root`, gid, [R + 0.05, 2.4, 0], box([0.3, 0.9, 0.9], "titanium"));
}
// second stage, payload adapter and ogive fairing
const STAGE2_TOP = 57.6;
add("stage2_body", "stack", [0, (INTER_TOP + STAGE2_TOP) / 2, 0], cyl(STAGE2_TOP - INTER_TOP, R, "white", 64));
add("stage2_band", "stack", [0, 51.2, 0], cyl(0.5, R + 0.012, "black", 64, false));
add("stage2_weld", "stack", [0, 55.0, 0], cyl(0.08, R + 0.012, "arm_white", 64, false));
add("adapter", "stack", [0, STAGE2_TOP + 0.35, 0], cyl(0.7, R + 0.1, "carbon", 64));
const FAIR_R = 2.6, FAIR_BASE = 58.3, FAIR_CYL_TOP = 62.6;
add("fairing_cyl", "stack", [0, (FAIR_BASE + FAIR_CYL_TOP) / 2, 0], cyl(FAIR_CYL_TOP - FAIR_BASE, FAIR_R, "white", 64));
add("fairing_ogive", "stack", [0, FAIR_CYL_TOP, 0], { geometry: { sphere: { radius: 1, segments: 96 } }, material: "white", cast_shadows: true, receive_shadows: true }, undefined, [FAIR_R, 8.0, FAIR_R]);
add("fairing_seam", "stack", [0, FAIR_BASE + 0.9, 0], cyl(0.06, FAIR_R + 0.01, "arm_white", 64, false));

// ------------------------------------------------------------------ service tower and crew-access arm
const TX = 12, HW = 3, TH = 84, LV = 12, STEP = TH / LV, T = 0.3;
for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
  add(`tw_post_${sx}_${sz}`, null, [TX + sx * HW, TH / 2, sz * HW], box([0.5, TH, 0.5], "steel"));
}
for (let l = 0; l <= LV; l++) {
  const yy = l * STEP;
  for (const sz of [-1, 1]) add(`tw_hx_${l}_${sz}`, null, [TX, yy, sz * HW], box([HW * 2, T, T], "steel_dark"));
  for (const sx of [-1, 1]) add(`tw_hz_${l}_${sx}`, null, [TX + sx * HW, yy, 0], box([T, T, HW * 2], "steel_dark"));
}
for (let l = 0; l < LV; l++) {
  const yc = l * STEP + STEP / 2;
  const L = Math.hypot(HW * 2, STEP);
  const ang = Math.atan2(HW * 2, STEP) / D2R * (l % 2 ? 1 : -1);
  for (const sx of [-1, 1]) add(`tw_dz_${l}_${sx}`, null, [TX + sx * HW, yc, 0], box([0.22, L, 0.22], "steel_dark"), [ang, 0, 0]);
  for (const sz of [-1, 1]) add(`tw_dx_${l}_${sz}`, null, [TX, yc, sz * HW], box([0.22, L, 0.22], "steel_dark"), [0, 0, -ang]);
}
// service platforms (open gratings seen as thin plates) and cap
for (const l of [3, 6, 9]) add(`tw_deck_${l}`, null, [TX, l * STEP + 0.1, 0], box([HW * 2 + 1, 0.12, HW * 2 + 1], "steel_dark"));
add("tw_cap", null, [TX, TH + 0.2, 0], box([HW * 2 + 1.2, 0.4, HW * 2 + 1.2], "steel_dark"));
add("tw_lightning", null, [TX, TH + 6.4, 0], cyl(12, 0.12, "steel", 8));
add("tw_beacon", null, [TX, TH + 12.6, 0], { geometry: { sphere: { radius: 0.5, segments: 12 } }, material: "beacon", cast_shadows: false });
// umbilical / service arms reaching the first stage
for (const [i, ay] of [[0, 14], [1, 28], [2, 38]] as const) {
  const x0 = TX - HW, x1 = R + 0.35;
  add(`svc${i}`, null, [(x0 + x1) / 2, ay, 0], box([x0 - x1, 0.55, 0.7], "arm_white"));
  add(`svc${i}_clamp`, null, [x1 - 0.1, ay, 0], box([0.5, 1.1, 1.3], "carbon"));
}
// crew-access arm: walkway with handrails, ending in a small enclosed room beside the second stage
const AY = 51.3, AX0 = TX - HW, AX1 = 4.9;
add("crew_walk", null, [(AX0 + AX1) / 2, AY, 0], box([AX0 - AX1, 0.25, 1.8], "arm_white"));
for (const s of [-1, 1]) {
  add(`crew_rail_top${s}`, null, [(AX0 + AX1) / 2, AY + 1.05, s * 0.88], box([AX0 - AX1, 0.07, 0.07], "steel"));
  add(`crew_rail_mid${s}`, null, [(AX0 + AX1) / 2, AY + 0.55, s * 0.88], box([AX0 - AX1, 0.05, 0.05], "steel"));
  for (let k = 0; k <= 6; k++) add(`crew_post${s}_${k}`, null, [AX1 + ((AX0 - AX1) * k) / 6, AY + 0.55, s * 0.88], box([0.06, 1.1, 0.06], "steel", {}, false));
}
add("crew_truss", null, [(AX0 + AX1) / 2, AY - 0.55, 0], box([AX0 - AX1, 0.3, 0.3], "steel_dark"));
add("crew_room", null, [3.55, AY + 1.0, 0], box([2.7, 2.6, 2.5], "arm_white"));
add("crew_room_roof", null, [3.55, AY + 2.4, 0], box([2.9, 0.2, 2.7], "steel"));
add("crew_door", null, [2.19, AY + 0.85, 0], box([0.06, 1.8, 1.0], "glass_dark", {}, false));
add("crew_window_a", null, [5.0, AY + 1.5, 1.27], box([1.0, 0.6, 0.06], "glass_dark", {}, false));
add("crew_window_b", null, [5.0, AY + 1.5, -1.27], box([1.0, 0.6, 0.06], "glass_dark", {}, false));

// ------------------------------------------------------------------ engine plume, exhaust and pad smoke (lift-off)
group("plume", "stack", [0, 0.3, 0]);
add("plume_hot", "plume", [0, -8.5, 0], cone(17, 1.35, "plume_hot", 32, false), [180, 0, 0]);
add("plume_core", "plume", [0, -14, 0], cone(28, 2.35, "plume_core", 32, false), [180, 0, 0]);
add("plume_outer", "plume", [0, -19, 0], cone(38, 4.4, "plume_outer", 32, false), [180, 0, 0]);
nodes.exhaust = {
  parent: "plume", transform: { position: [0, -0.5, 0] },
  particles: {
    count: 5000, lifetime: 4, speed: 20, size: 1.6, grow: 5, drag: 0.35, glow: 1.4, trail: true,
    emitter: { box: { size: [3, 0.2, 3] } }, direction: [0, -1, 0], spread: 14,
    colors: ["#fff0c0", "#ffb35a", "#d9c7b4", "#9b948d", "#6f6a66"],
  },
};
nodes.padsmoke = {
  transform: { position: [0, 1.5, 6] },
  particles: {
    count: 900, lifetime: 6, speed: 7, size: 2.2, grow: 4, drag: 0.6, glow: 1.0, preset: "smoke",
    emitter: { box: { size: [6, 0.5, 14] } }, direction: [0, 0.15, 1], spread: 55, gravity: [0, 0.2, 0],
    colors: ["#ffd9a8", "#d6cdc4", "#a39d98", "#7a7571"],
  },
  opacity: 1,
};

// ------------------------------------------------------------------ scene
const LIFTOFF = 7;
const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Heavy-lift booster (hand-authored, not model output)",
    description: "Original unbranded two-stage orbital booster, about 70 m tall, on a dusk launch pad with a service tower and crew-access arm. Hand-authored; not model output.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [-70, 16, 175], target: [4, 42, 0], fov: 28, far: 900 },
  environment: {
    background: {
      sky: {
        zenith: "#0c2457", horizon: "#ff9650", ground: "#3a3022", haze: 0.55,
        sun: { azimuth: 300, elevation: 3.5, color: "#ffb36b", intensity: 1.2, glow: 1.0, size: 1.5 },
        glow: { azimuth: 300, color: "#ff8a3a", height: 14, intensity: 0.9, width: 1.0 },
        clouds: { coverage: 0.3, layers: 2, color: "#ffc59a", shade: "#5a4a6a", underlight: "#ff9b55" },
      },
    },
    fog: { color: "#e0976a", density: 0.0018 },
    reflections: "sunset",
  },
  lighting: {
    rig: null,
    shadows: { softness: 0.8, strength: 0.85, cascades: 3, distance: 400 },
    lights: {
      sun: { directional: { direction: [0.85, -0.2, -0.45], intensity: 2.8, color: "#ffb774", cast_shadows: true } },
      sky: { ambient: { intensity: 0.42, color: "#a39da0" } },
      fill: { directional: { direction: [-0.4, -0.3, 0.8], intensity: 0.45, color: "#8fa2ff" } },
      flame_light: { point: { position: [0, -6, 0], parent: "plume", intensity: 160, color: "#ffa04a", range: 80 } },
    },
  },
  post: { tone_mapping: "aces", exposure: 0.8, bloom: 0.3, bloom_threshold: 1.15, vignette: 0.28, grain: 0.03, msaa: 4 },
  materials,
  nodes,
  timeline: {
    duration: LIFTOFF, loop: "once",
    tracks: {
      rise: track("stack", "position", [
        key(0, [0, 0, 0]), key(1.7, [0, 0, 0], "linear"), key(3, [0, 1.5, 0], "ease_in_quad"),
        key(4.5, [0, 16, 0], "ease_in_quad"), key(6, [0, 52, 0], "ease_in_quad"), key(7, [0, 92, 0], "ease_in_quad"),
      ]),
      plume_scale: track("plume", "scale", [
        key(0, [0, 0, 0]), key(0.9, [0, 0, 0], "linear"), key(1.7, [0.9, 0.7, 0.9], "ease_out_cubic"), key(3.5, [1, 1, 1], "linear"), key(7, [1.2, 1.4, 1.2], "linear"),
      ]),
      exhaust_fade: track("exhaust", "opacity", [key(0, 0), key(1.5, 0, "linear"), key(1.9, 1, "ease_out_quad")]),
      smoke_fade: track("padsmoke", "opacity", [key(0, 0), key(1.0, 0, "linear"), key(1.8, 1, "ease_out_quad"), key(7, 0.55, "linear")]),
      // Orbit ~85° around the pad after ignition, rising and pulling back as the stack climbs.
      cam_pos: track("$camera", "position", [
        key(0, [-70, 16, 175]),
        key(1.7, [-70, 16, 175], "linear"),
        key(4.5, [62, 28, 190], "ease_in_out_sine"),
        key(7, [196, 48, 99], "ease_in_out_sine"),
      ]),
      cam_look: track("$camera", "look_at", [
        key(0, [4, 42, 0]),
        key(1.7, [4, 42, 0], "linear"),
        key(4.5, [4, 58, 0], "ease_in_out_sine"),
        key(7, [4, 85, 0], "ease_in_out_sine"),
      ]),
      cam_fov: track("$camera", "fov", [key(0, 28), key(1.7, 28, "linear"), key(7, 46, "ease_in_out_sine")]),
    },
  },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

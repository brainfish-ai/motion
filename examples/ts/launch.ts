/**
 * Sticker-slap launch film: a real 3D desk, laptop and glossy stickers, built
 * and rendered with Motion SDK. Three combos (Three.js, Blender, Motion), a
 * pullback, then a push into the Motion mark that becomes a dark, grid-lined end card. Hand-authored.
 *
 *   node examples/ts/launch.ts > launch.json   (textures: apps/docs/public/showcase/launch)
 *
 * Timing sits on a 100 BPM grid (BEAT = 0.6 s): sticker slaps on the beat,
 * labels one beat later, state changes on the off-beat.
 */
import { defineScene, key, mesh, track, type Easing, type Font, type Geometry, type Material, type Node, type Track, type Vec3 } from "@motion-sdk/scene";
import { glbDataUri, toGlb, type Mesh } from "@motion-sdk/scene/model";
import { CARD, GRID, SHADOW_UV, STICKER_UV, type Rect } from "./launch-layout.ts";
import { peelGlb } from "./launch-peel.ts";

const BEAT = 0.6;
const b = (n: number) => +(n * BEAT).toFixed(4);
const D = 15.0;
const F = 1 / 30;
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};

/** Where the film's textures live on the docs site (see examples/gen/gen_launch_assets.py). */
export const LAUNCH = "/showcase/launch";

// The engine gives a scene 64 texture slots (one per material map; maps past the 64th render plain
// white), so stickers, shadows and end-card type share three atlases. A quad lying flat (facing +y,
// where `plane` + FLAT would sit) carries each piece's UV cell, so a sticker is one node + one shared
// material instead of one material and one texture each.
const quadCache = new Map<string, Geometry>();
function cell(rect: Rect): Geometry {
  const k = rect.join(",");
  let g = quadCache.get(k);
  if (!g) {
    const [u, v, du, dv] = rect;
    const mesh: Mesh = {
      positions: new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      uvs: new Float32Array([u, v, u + du, v, u + du, v + dv, u, v + dv]), // v runs down the image, so the cell's top edge is the far (-z) edge
      indices: new Uint32Array([0, 3, 2, 0, 2, 1]),
    };
    g = { model: { src: glbDataUri(toGlb([{ name: "cell", mesh }], { quantize: false })) } };
    quadCache.set(k, g);
  }
  return g;
}
/** A filler sticker's face from the sticker atlas (hero art keeps its own 1024 texture and a plain plane). */
const faceMesh = (tex: string): Node["mesh"] => (STICKER_UV[tex] ? mesh(cell(STICKER_UV[tex]), { material: "stk" }) : mesh({ plane: { size: [1, 1] } }, { material: tex }));
const faceXform = (tex: string, w: number, h = w, pos?: Vec3): Node["transform"] =>
  STICKER_UV[tex] ? { ...(pos ? { position: pos } : {}), scale: [w, 1, h] } : { ...(pos ? { position: pos } : {}), rotation: FLAT, scale: [w, h, 1] };
/** A drop shadow's soft cell from the shared atlas. */
const shadowMesh = (key: string): Node["mesh"] => ({ geometry: cell(SHADOW_UV[key]), material: "shd", cast_shadows: false });

const LID: [number, number] = [26, 23]; // x by z
const TOP = 0.61; // top face of the lid above the laptop's centre
const FLAT: Vec3 = [-90, 0, 0];

// ---------------------------------------------------------------- desk, mat, sheet, props
nodes.desk = { transform: { rotation: FLAT }, mesh: { geometry: { plane: { size: [220, 220] } }, material: "wood", cast_shadows: false } };
nodes.mat = { transform: { position: [-33, 0.05, -9], rotation: [0, 4, 0] }, mesh: mesh({ box: { size: [30, 0.1, 24] } }, { material: "mat" }) };
nodes.sheet = { transform: { position: [-26.5, 0.115, -7.5], rotation: [0, -9, 0] } };
nodes.sheet_paper = { parent: "sheet", mesh: mesh({ box: { size: [11, 0.03, 14] } }, { material: "paper" }) };
// stickers still on the sheet, and the silver backing where the donut sticker was
const onSheet: Array<[string, number, number, number]> = [["dc_sparkle", -2.9, -4.7, 2.8], ["dc_lens", 2.9, -4.6, 2.8], ["dc_agent", -2.8, 4.7, 2.9], ["dc_cog", 2.9, 4.7, 2.8], ["dc_spring", -4.2, 0.2, 2.5], ["dc_terminal", 4.3, -0.1, 2.5]];
onSheet.forEach(([tex, x, z, s], i) => {
  const ry = i % 2 ? 7 : -6;
  nodes[`sheet_s${i}`] = { parent: "sheet", transform: { position: [x, 0.02, z], rotation: [0, ry, 0] } };
  nodes[`sheet_s${i}_m`] = { parent: `sheet_s${i}`, transform: faceXform(tex, s), mesh: { ...faceMesh(tex)!, cast_shadows: false } };
  nodes[`sheet_sh${i}`] = { parent: "sheet", transform: { position: [x + 0.07, 0.0165, z + 0.1], rotation: [0, ry, 0] } };
  nodes[`sheet_sh${i}_m`] = { parent: `sheet_sh${i}`, transform: { scale: [s * 1.2, 1, s * 1.2] }, mesh: shadowMesh(`sh_${tex}`) };
});
const PS = 4.4; // peeling sticker size
nodes.foil = { parent: "sheet", transform: { position: [0.3, 0.018, 0], rotation: FLAT }, mesh: { geometry: { plane: { size: [PS, PS] } }, material: "sheetcut", cast_shadows: false } };
// the peeling donut sticker (morph targets drive the curl)
const PEEL0 = 0.1, PEEL1 = 1.25;
nodes.peel = { parent: "sheet", transform: { position: [0.3, 0.03, 0] } };
const peelSrc = peelGlb(PS, PS, PEEL0, PEEL1);
nodes.peel_f = { parent: "peel", mesh: { geometry: { model: { src: peelSrc, mesh: "front", animation: { clip: "peel", loop: false } } }, material: "st_donut_a" } };
nodes.peel_b = { parent: "peel", mesh: { geometry: { model: { src: peelSrc, mesh: "back", animation: { clip: "peel", loop: false } } }, material: "backing" } };
nodes.peel_sh = { parent: "sheet", transform: { position: [0.55, 0.0185, 0.35] } };
nodes.peel_sh_m = { parent: "peel_sh", transform: { scale: [PS * 1.2, 1, PS * 1.2] }, mesh: shadowMesh("sh_st_donut_a") };
tracks.peel_sh_vis = track("peel_sh", "opacity", [key(0, 0.55, "linear"), key(PEEL0 + 0.35, 0.5, "ease_in_quad"), key(PEEL1 + 0.15, 0.12, "linear"), key(PEEL1 + 0.4, 0, { steps: 1 })]);
tracks.peel_sh_sc = track("peel_sh", "scale", [key(0, [1, 1, 1], "linear"), key(PEEL0 + 0.35, [1, 1, 1], "ease_out_quad"), key(PEEL1 + 0.3, [1.6, 1, 1])]);
tracks.peel_lift = track("peel", "position", [key(0, [0.3, 0.03, 0], "linear"), key(PEEL1 - 0.2, [0.3, 0.03, 0], "ease_in_cubic"), key(PEEL1 + 0.45, [8, 11, -7], "ease_out_quad")]);
tracks.peel_spin = track("peel", "rotation", [key(0, [0, 0, 0], "linear"), key(PEEL1 - 0.2, [0, 0, 0], "ease_in_cubic"), key(PEEL1 + 0.45, [-20, -35, 40], "ease_out_quad")]);
tracks.peel_hide = track("peel", "opacity", [key(0, 1, { steps: 1 }), key(PEEL1 + 0.45, 0, { steps: 1 })]);

// mug (matte blue) and terracotta pot plant, top-left and top-right of the laptop
nodes.mug = { transform: { position: [-12.5, 0, -21] } };
nodes.mug_body = { parent: "mug", transform: { position: [0, 2.4, 0] }, mesh: mesh({ cylinder: { radius: 2.3, height: 4.8 } }, { material: "mug" }) };
nodes.mug_coffee = { parent: "mug", transform: { position: [0, 4.55, 0], rotation: FLAT }, mesh: mesh({ shape: { circle: 2.0 } }, { material: "coffee" }) };
nodes.mug_handle = { parent: "mug", transform: { position: [2.4, 2.5, 0], rotation: [0, 0, 0] }, mesh: mesh({ torus: { radius: 1.05, tube: 0.32 } }, { material: "mug" }) };
nodes.plant = { transform: { position: [14.5, 0, -21] } };
nodes.pot = { parent: "plant", transform: { position: [0, 2.1, 0] }, mesh: mesh({ cylinder: { radius: 2.7, height: 4.2 } }, { material: "pot" }) };
nodes.pot_rim = { parent: "plant", transform: { position: [0, 4.0, 0] }, mesh: mesh({ cylinder: { radius: 3.0, height: 0.8 } }, { material: "pot" }) };
nodes.soil = { parent: "plant", transform: { position: [0, 4.35, 0], rotation: FLAT }, mesh: mesh({ shape: { circle: 2.7 } }, { material: "soil" }) };
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * 360, tilt = 28 + (i % 3) * 12;
  nodes[`leaf${i}`] = { parent: "plant", transform: { position: [0, 4.4, 0], rotation: [tilt, a, 0] } };
  nodes[`leaf${i}m`] = { parent: `leaf${i}`, transform: { position: [0, 2.0 + (i % 2) * 0.6, 0], scale: [0.55, 2.3 + (i % 3) * 0.4, 0.14] }, mesh: mesh({ sphere: { radius: 1 } }, { material: i % 2 ? "leaf" : "leaf2" }) };
}

// ---------------------------------------------------------------- laptop
nodes.laptop = { transform: { position: [0, 0.62, 0] } };
nodes.lap_body = { parent: "laptop", mesh: mesh({ rounded_box: { size: [LID[0], 1.2, LID[1]], radius: 0.55 } }, { material: "alu" }) };
nodes.lap_top = { parent: "laptop", transform: { position: [0, TOP - 0.005, 0], rotation: FLAT }, mesh: { geometry: { shape: { rect: [LID[0] - 0.5, LID[1] - 0.5], radius: 0.45 } }, material: "lid", cast_shadows: false } };

let lay = 0;
/** Soft drop-shadow decal under a sticker; while the sticker is in the air it is bigger and fainter. */
function shadowFor(id: string, tex: string, x: number, z: number, size: [number, number], r: number, t: number | null, parent = "laptop") {
  const sid = `${id}_sh`;
  nodes[sid] = { parent, transform: { position: [x + 0.22, TOP + 0.002, z + 0.34], rotation: [0, r, 0] } };
  nodes[`${sid}_m`] = { parent: sid, transform: { scale: [size[0], 1, size[1]] }, mesh: shadowMesh(tex) };
  if (t !== null) {
    tracks[`${sid}_vis`] = track(sid, "opacity", [key(0, 0, { steps: 1 }), key(t - 0.14, 0.3, "ease_in_quad"), key(t, 1)]);
    tracks[`${sid}_grow`] = track(sid, "scale", [key(0, [1.3, 1, 1.3], "linear"), key(t - 0.14, [1.3, 1, 1.3], "ease_in_quad"), key(t, [1, 1, 1])]);
  }
}
/** A flat textured sticker on the lid at (x, z), size s, turned `r` degrees. */
function sticker(id: string, tex: string, x: number, z: number, s: number, r = 0, parent = "laptop"): string {
  lay++;
  nodes[id] = { parent, transform: { position: [x, TOP + 0.004 + lay * 0.003, z], rotation: [0, r, 0] } };
  nodes[`${id}_m`] = { parent: id, transform: faceXform(tex, s), mesh: faceMesh(tex) };
  if (parent === "laptop") shadowFor(id, `sh_${tex}`, x, z, [s * 1.25, s * 1.25], r, null);
  return id;
}

/** Slap: appear high and big, drop onto the lid, squash, then wobble to rest (specular moves with the tilt). */
function slap(id: string, t: number, rest: Vec3, r: number, power = 1) {
  const up = 2.4 * power, s0 = 1 + 0.2 * power;
  const lift = (h: number): Vec3 => [rest[0], rest[1] + h, rest[2]];
  tracks[`${id}_vis`] = track(id, "opacity", [key(0, 0, { steps: 1 }), key(t - 0.14, 1)]);
  tracks[`${id}_drop`] = track(id, "position", [key(0, lift(up), "linear"), key(t - 0.14, lift(up), "ease_in_quad"), key(t, rest)]);
  tracks[`${id}_sq`] = track(id, "scale", [
    key(0, [s0, 1, s0], "linear"), key(t - 0.14, [s0, 1, s0], "ease_in_quad"),
    key(t, [1 + 0.13 * power, 1, 1 - 0.1 * power], "ease_out_quad"), key(t + 0.09, [1 - 0.06 * power, 1, 1 + 0.07 * power], "ease_in_out_sine"),
    key(t + 0.19, [1 + 0.025 * power, 1, 0.98], "ease_in_out_sine"), key(t + 0.33, [1, 1, 1]),
  ]);
  tracks[`${id}_wob`] = track(id, "rotation", [
    key(0, [10, r + 9, 4], "linear"), key(t - 0.14, [10, r + 9, 4], "ease_in_quad"),
    key(t, [-5 * power, r - 3, -3], "ease_out_quad"), key(t + 0.1, [4 * power, r + 2, 2.5], "ease_in_out_sine"),
    key(t + 0.22, [-1.6, r - 0.8, -1], "ease_in_out_sine"), key(t + 0.4, [0, r, 0]),
  ]);
}

/** Swap a sticker's face from A to B with a little pop. */
function swap(id: string, a: string, bId: string, t: number) {
  tracks[`${a}_off`] = track(a, "opacity", [key(0, 1, { steps: 1 }), key(t, 0)]);
  tracks[`${bId}_on`] = track(bId, "opacity", [key(0, 0, { steps: 1 }), key(t, 1)]);
  tracks[`${id}_pop`] = track(`${id}_pop`, "scale", [key(0, [1, 1, 1], "linear"), key(t - 0.05, [1, 1, 1], "ease_out_quad"), key(t + 0.04, [1.07, 1, 1.07], "spring_bouncy"), key(t + 0.35, [1, 1, 1])]);
}

/** A two-state sticker: group (slapped) > pop group > face A and face B. */
function stateSticker(id: string, texA: string, texB: string, x: number, z: number, s: number, r: number, tSlap: number, tSwap: number, power = 1, mid?: [string, number]) {
  lay++;
  const rest: Vec3 = [x, TOP + 0.004 + lay * 0.003, z];
  nodes[id] = { parent: "laptop", transform: { position: rest, rotation: [0, r, 0] } };
  nodes[`${id}_pop`] = { parent: id };
  nodes[`${id}_a`] = { parent: `${id}_pop`, transform: faceXform(texA, s), mesh: faceMesh(texA) };
  nodes[`${id}_b`] = { parent: `${id}_pop`, transform: faceXform(texB, s, s, [0, 0.002, 0]), mesh: faceMesh(texB) };
  slap(id, tSlap, rest, r, power);
  shadowFor(id, `sh_${texA}`, x, z, [s * 1.25, s * 1.25], r, tSlap);
  if (mid) {
    nodes[`${id}_m`] = { parent: `${id}_pop`, transform: faceXform(mid[0], s, s, [0, 0.001, 0]), mesh: faceMesh(mid[0]) };
    tracks[`${id}_a_off`] = track(`${id}_a`, "opacity", [key(0, 1, { steps: 1 }), key(mid[1], 0)]);
    tracks[`${id}_m_vis`] = track(`${id}_m`, "opacity", [key(0, 0, { steps: 1 }), key(mid[1], 1, { steps: 1 }), key(tSwap, 0)]);
    tracks[`${id}_b_on`] = track(`${id}_b`, "opacity", [key(0, 0, { steps: 1 }), key(tSwap, 1)]);
    tracks[`${id}_pop`] = track(`${id}_pop`, "scale", [key(0, [1, 1, 1], "linear"), key(mid[1] - 0.04, [1, 1, 1], "ease_out_quad"), key(tSwap + 0.04, [1.08, 1, 1.08], "spring_bouncy"), key(tSwap + 0.4, [1, 1, 1])]);
  } else swap(id, `${id}_a`, `${id}_b`, tSwap);
}

type T = { content: string; font: Font; size: number; mat: string; z: number; ls?: number };
/** Cream label card with name / description / repo path, slapped a beat after its sticker. */
function labelCard(id: string, x: number, z: number, w: number, r: number, t: number, lines: T[], parent = "laptop", h = 2.25) {
  lay++;
  const rest: Vec3 = [x, TOP + 0.03 + lay * 0.003, z];
  nodes[id] = { parent, transform: { position: rest, rotation: [0, r, 0] } };
  nodes[`${id}_card`] = { parent: id, mesh: mesh({ rounded_box: { size: [w, 0.05, h], radius: 0.025 } }, { material: "cream" }) };
  nodes[`${id}_card2`] = { parent: id, transform: { position: [0, 0.026, 0], rotation: FLAT }, mesh: { geometry: { shape: { rect: [w, h], radius: 0.32 } }, material: "cream", cast_shadows: true } };
  nodes[`${id}_card`].mesh!.geometry = { shape: { rect: [w + 0.06, h + 0.06], radius: 0.34 } };
  nodes[`${id}_card`].transform = { position: [0, 0.02, 0], rotation: FLAT };
  nodes[`${id}_card`].mesh!.material = "creamedge";
  lines.forEach((l, i) => {
    nodes[`${id}_t${i}`] = { parent: id, transform: { position: [-w / 2 + 0.38, 0.03, l.z], rotation: FLAT }, text: { content: l.content, font: l.font, size: l.size, align: "left", material: l.mat, letter_spacing: l.ls ?? 0 } };
  });
  slap(id, t, rest, r, 0.7);
  shadowFor(id, "sh_label", x, z, [w * 1.18, h * 1.6], r, t, parent);
}
const label3 = (name: string, desc: string, repo: string): T[] => [
  { content: name, font: "inter_bold", size: 0.6, mat: "ink", z: -0.5, ls: -0.02 },
  { content: desc, font: "inter", size: 0.3, mat: "ink", z: 0.28 },
  { content: repo, font: "jetbrains_mono", size: 0.21, mat: "grey", z: 0.78 },
];

// filler stickers (original Motion-themed designs), slapped on during the pullback on 16th-note steps, a left/right pair per step.
function slapSticker(id: string, tex: string, x: number, z: number, sz: number, r: number, t: number, power = 0.55) {
  lay++;
  const rest: Vec3 = [x, TOP + 0.004 + lay * 0.003, z];
  nodes[id] = { parent: "laptop", transform: { position: rest, rotation: [0, r, 0] } };
  nodes[`${id}_m`] = { parent: id, transform: faceXform(tex, sz), mesh: faceMesh(tex) };
  slap(id, t, rest, r, power);
  shadowFor(id, `sh_${tex}`, x, z, [sz * 1.25, sz * 1.25], r, t);
}
const FILL0 = b(14); // 8.4 s
const fillL: Array<[string, number, number, number]> = [["dc_hello", -9.7, -8.6, 4.0], ["dc_cube", -9.7, -5.3, 3.5], ["dc_bounce", -9.7, -1.7, 3.6], ["dc_braces", -9.7, 1.75, 3.6], ["dc_agent", -9.7, 5.2, 3.6], ["dc_cog", -9.7, 8.65, 3.5]];
const fillR: Array<[string, number, number, number]> = [["dc_frames", 9.7, -8.6, 3.8], ["dc_planet", 9.7, -5.15, 3.8], ["dc_seal", 9.7, -1.7, 3.6], ["dc_chip", 9.7, 1.75, 3.7], ["dc_spring", 9.7, 5.2, 3.6], ["dc_terminal", 9.7, 8.65, 3.9]];
const rotL = [4,  -5,  4,  -3,  5,  -4], rotR = [-4,  5,  -3,  4,  -5,  3];
fillL.forEach(([tex, x, z, sz], i) => slapSticker(`fillL${i}`, tex, x, z, sz, rotL[i], FILL0 + 0.15 * i));
fillR.forEach(([tex, x, z, sz], i) => slapSticker(`fillR${i}`, tex, x, z, sz, rotR[i], FILL0 + 0.15 * i + 0.075));
slapSticker("fillX0", "dc_graph", -6.6, -9.35, 2.4, -6, FILL0 + 0.15 * 6, 0.45);
slapSticker("fillX1", "dc_sparkle", 5.9, -9.3, 2.5, 6, FILL0 + 0.15 * 6 + 0.075, 0.45);

// ---------------------------------------------------------------- the three combos
// 1. Three.js: frosted donut -> neon wireframe donut
const T1 = b(4), T2 = b(7), T3 = b(10);
stateSticker("s1", "st_donut_a", "st_donut_b", -2.6, -6.4, 4.8, -6, T1, T1 + b(1.75));
labelCard("l1", -1.0, -3.05, 7.4, 3, T1 + BEAT, label3("Three.js", "real 3D in any tab, written by hand", "mrdoob/three.js"));
// 2. Blender: rubber duck in a speech bubble -> a cursor clicks it
stateSticker("s2", "st_duck_a", "st_duck_b", 2.4, -0.35, 4.9, 5, T2, T2 + b(1.75));
labelCard("l2", 2.9, 3.0, 6.2, -3, T2 + BEAT, label3("Blender", "powerful, click by click", "blender.org"));
// 3. Motion (hero): the comet mark; two frames snap into one; green check
// Motion hero: just the official mark (icon-light.svg), die-cut to its silhouette. Bigger slap, holo sweep, then a check.
const HS = 6.6;
{
  lay++;
  const rest: Vec3 = [-0.3, TOP + 0.004 + lay * 0.003, 6.1];
  nodes.s3 = { parent: "laptop", transform: { position: rest, rotation: [0, -3, 0] } };
  nodes.s3_pop = { parent: "s3" };
  nodes.s3_a = { parent: "s3_pop", transform: faceXform("st_fire", HS), mesh: faceMesh("st_fire") };
  slap("s3", T3, rest, -3, 1.35);
  shadowFor("s3", "sh_st_fire", rest[0], rest[2], [HS * 1.25, HS * 1.25], -3, T3);
  // small answering pop when the check lands
  tracks.s3_pop = track("s3_pop", "scale", [key(0, [1, 1, 1], "linear"), key(T3 + b(2.5) - 0.02, [1, 1, 1], "ease_out_quad"), key(T3 + b(2.5) + 0.06, [1.05, 1, 1.05], "spring_bouncy"), key(T3 + b(2.5) + 0.4, [1, 1, 1])]);
}
labelCard("l3", 0.3, 9.15, 8.6, 2, T3 + BEAT, label3("Motion", "the first AI-native, deterministic 3D engine", "motionsdk.dev"), "laptop", 2.25);
// green check badge slaps onto the hero's corner
lay++;
const chkRest: Vec3 = [1.8, TOP + 0.09, 7.2];
nodes.chk = { parent: "laptop", transform: { position: chkRest } };
nodes.chk_m = { parent: "chk", transform: faceXform("st_check", 1.7), mesh: faceMesh("st_check") };
slap("chk", T3 + b(2.5), chkRest, 10, 0.6);
shadowFor("chk", "sh_st_check", chkRest[0], chkRest[2], [2.1, 2.1], 10, T3 + b(2.5));
// hologram sweep across the hero on landing: a 12-frame flipbook (20 fps) masked to the sticker's own outline.
// The flipbook plays on scene time, and 5.4 s x 20 fps = frame 108 = 0 mod 12, so frame 0 lands on the slap.
nodes.holo = { parent: "s3_pop", transform: { position: [0, 0.004, 0], rotation: FLAT }, mesh: { geometry: { plane: { size: [HS, HS] } }, material: "holo", cast_shadows: false } };
tracks.holo_vis = track("holo", "opacity", [key(0, 0, { steps: 1 }), key(T3, 1, { steps: 1 }), key(T3 + 0.6, 0, { steps: 1 })]);

// ---------------------------------------------------------------- pullback: float + iridescent sweep
const PB0 = b(13), PB1 = b(17);
const SWAP = 10.8; // the hero sticker hands over to the end-card mark here (laptop level and still)
tracks.lap_float = track("laptop", "position", [key(0, [0, 0.62, 0], "linear"), key(PB0 + 0.3, [0, 0.62, 0], "ease_in_out_sine"), key(PB1, [0, 1.6, 0], "linear"), key(D, [0, 1.6, 0])]);
tracks.lap_rot = track("laptop", "rotation", [
  key(0, [0, 0, 0], "linear"), key(PB0 + 0.3, [0, 0, 0], "ease_in_out_sine"), key(PB0 + 1.2, [1.2, 0, -0.8], "ease_in_out_sine"), key(PB1, [-0.8, 0, 0.6], "ease_in_out_sine"),
  key(SWAP - 0.25, [0, 0, 0], "linear"), key(D, [0, 0, 0]),
]);
// iridescent sweep across the lid only: a 24-frame flipbook at 20 fps masked to the lid (8.4 s x 20 = frame 168 = 0 mod 24)
const SW = b(14);
nodes.sweep = { parent: "laptop", transform: { position: [0, TOP + 0.08, 0], rotation: FLAT }, mesh: { geometry: { plane: { size: [LID[0] - 0.4, LID[1] - 0.4] } }, material: "lidsweep", cast_shadows: false } };
tracks.sweep_vis = track("sweep", "opacity", [key(0, 0, { steps: 1 }), key(SW, 1, { steps: 1 }), key(SW + 1.2, 0, { steps: 1 })]);

// ---------------------------------------------------------------- end card (Vercel-launch inspired, original art)
// A black card floats in world space just above the lid. At SWAP the hero sticker hands over to an identical
// plane above the card plane; the scene dissolves to black under it, the sticker turns into the white mark,
// the grid draws in and the type staggers up. The type is pre-rendered in Geist / Geist Mono (SIL OFL 1.1) and
// packed into card-atlas.png; examples/ts/launch-layout.ts says where each piece sits.
const EK = 4.6; // emissive boost so card whites read white through the film's -0.95 exposure
// No emissive_map: it mis-samples in this many-texture scene. A constant emissive is premultiplied by the map alpha,
// so white-glyph textures whose alpha carries the tone stay clean and simply get brighter.
const textMat: Material = { color: "#ffffff", unlit: true, opacity: 0.99, map: { texture: "card_atlas" }, emissive: "#ffffff", emissive_intensity: EK };
const YB = 2.5; // card plane height (lid top + stickers end below 2.4 while the laptop floats at 1.6)
const HERO_LOCAL = (nodes.s3.transform as { position: Vec3 }).position;
const HERO: Vec3 = [HERO_LOCAL[0], 1.6 + HERO_LOCAL[1], HERO_LOCAL[2]];
const MZ = GRID.markZ;
const CZ = HERO[2] - MZ; // card centre, so the logo's resting spot sits right where the sticker was
const at = (x: number, z: number, layer: number): Vec3 => [x, YB + 0.008 * layer, CZ + z];
const flat = (id: string, parent: string, mat: string, w: number, h: number, pos: Vec3 = [0, 0, 0]) => {
  nodes[id] = { parent, transform: { position: pos, rotation: FLAT }, mesh: { geometry: { plane: { size: [w, h] } }, material: mat, cast_shadows: false } };
};
/** A piece of end-card type: its cell of the card atlas, at its size on the card. */
const type = (id: string, parent: string, n: string) => {
  const { w, h, uv } = CARD[n];
  nodes[id] = { parent, transform: { scale: [w, 1, h] }, mesh: { geometry: cell(uv), material: "vtext", cast_shadows: false } };
};
// black dissolve
nodes.e_black = { transform: { position: [0, YB, CZ] } };
flat("e_black_m", "e_black", "vblack", 600, 600);
const DIS0 = SWAP + 0.05, DIS1 = SWAP + 0.5;
tracks.e_black_vis = track("e_black", "opacity", [key(0, 0, { steps: 1 }), key(DIS0, 0, "ease_in_out_sine"), key(DIS1, 1, { steps: 1 }), key(DIS1 + F, 0)]);
// labels are the only blended things on the lid that read: fade them with the dissolve (blended draws ignore depth order)
// The fade plane rides directly under the camera (see camFollow below): blended draws sort by centre distance, so it
// then sorts nearer than everything on the lid (dissolving labels and decals too) and farther than the mark above it.
nodes.e_solid = { transform: { position: [0, -60, CZ] } }; // (dots plane rides on it)
flat("e_solid_m", "e_solid", "vsolid", 400, 400);
tracks.e_solid_on = track("e_solid", "position", [key(0, [0, -60, CZ], { steps: 1 }), key(DIS1, [0, YB - 0.004, CZ])]);
// dot grid + glow (under the mark)
nodes.e_dots = { parent: "e_solid", transform: { position: [0, 0.002, -CZ + CZ] } };
flat("e_dots_m", "e_dots", "vdots", 18.8, 18.8);
tracks.e_dots_in = track("e_dots_m", "color", [key(0, "#000000", "linear"), key(SWAP + 0.45, "#000000", "ease_in_out_sine"), key(SWAP + 1.2, "#ffffff")]);
nodes.e_glow = { transform: { position: at(0, MZ, 2) } };
flat("e_glow_m", "e_glow", "glow", 12.5, 12.5);
tracks.e_glow_vis = track("e_glow", "opacity", [key(0, 0, { steps: 1 }), key(SWAP + 0.5, 0, "ease_out_cubic"), key(SWAP + 1.35, 0.75)]);
tracks.e_glow_sc = track("e_glow", "scale", [key(0, [0.45, 1, 0.45], "linear"), key(SWAP + 0.5, [0.45, 1, 0.45], "ease_out_cubic"), key(SWAP + 1.5, [1, 1, 1], "ease_in_out_sine"), key(D, [1.08, 1, 1.08])]);
tracks.e_glow_rot = track("e_glow", "rotation", [key(0, [0, 0, 0], "linear"), key(SWAP + 0.5, [0, 0, 0], "linear"), key(D, [0, 75, 0])]);
// hairline grid: full-bleed rails + row rules, each drawn in from one end (parent scales along the line)
const LW = 0.026, LEN_V = 19.2, LEN_H = 15.6;
GRID.vx.forEach((x, i) => {
  const id = `e_lv${i}`, t0 = SWAP + 0.5 + 0.08 * i;
  nodes[id] = { transform: { position: at(x, i ? LEN_V / 2 : -LEN_V / 2, 3), scale: [1, 1, 0.001] } };
  flat(`${id}_m`, id, "vline", LW, LEN_V, [0, 0, i ? -LEN_V / 2 : LEN_V / 2]);
  tracks[`${id}_draw`] = track(id, "scale", [key(0, [1, 1, 0.001], "linear"), key(t0, [1, 1, 0.001], "ease_in_out_cubic"), key(t0 + 0.7, [1, 1, 1])]);
});
const hline = (id: string, z: number, x0: number, len: number, t0: number, dir: 1 | -1) => {
  nodes[id] = { transform: { position: at(dir > 0 ? x0 : x0 + len, z, 3), scale: [0.001, 1, 1] } };
  flat(`${id}_m`, id, "vline", len, LW, [dir * len / 2, 0, 0]);
  tracks[`${id}_draw`] = track(id, "scale", [key(0, [0.001, 1, 1], "linear"), key(t0, [0.001, 1, 1], "ease_out_cubic"), key(t0 + 0.6, [1, 1, 1])]);
};
GRID.hzFull.forEach((z, i) => hline(`e_lh${i}`, z, -LEN_H / 2, LEN_H, SWAP + 0.6 + 0.06 * i, i % 2 ? -1 : 1));
// crosshairs where the rails meet the rules
let pi = 0;
for (const z of GRID.hzFull) for (const x of GRID.vx) {
  const id = `e_px${pi}`, t0 = SWAP + 1.05 + 0.03 * pi++;
  nodes[id] = { transform: { position: at(x, z, 4), scale: [0.001, 1, 0.001] } };
  flat(`${id}_a`, id, "vplus", 0.46, 0.03); flat(`${id}_b`, id, "vplus", 0.03, 0.46); // crosshair from two hairlines
  tracks[`${id}_pop`] = track(id, "scale", [key(0, [0.001, 1, 0.001], "linear"), key(t0, [0.001, 1, 0.001], "ease_out_back"), key(t0 + 0.3, [1, 1, 1])]);
}
// the mark: starts as an exact copy of the hero sticker (+ its check), ends as the white logo
const MS0 = (YB + 17.5 - HERO[1]) / (YB + 17.5 - (YB + 0.05)); // cancel the small height difference at the hand-over
nodes.e_mark = { transform: { position: [HERO[0], YB + 0.05, HERO[2]], rotation: [0, -3, 0], scale: [MS0, 1, MS0] } };
flat("e_mark_s", "e_mark", "st_fire", HS, HS, [0, 0.002, 0]);
flat("e_mark_m", "e_mark", "mark", HS, HS, [0, 0.004, 0]);
{ // the check badge rides along, then fades with the scene
  const dx = chkRest[0] - HERO_LOCAL[0], dz = chkRest[2] - HERO_LOCAL[2], a = (-3 * Math.PI) / 180;
  const lx = dx * Math.cos(a) - dz * Math.sin(a), lz = dx * Math.sin(a) + dz * Math.cos(a); // undo the parent's -3 deg turn
  nodes.e_chk = { parent: "e_mark", transform: { position: [lx, 0.006, lz], rotation: [0, 13, 0] } };
  flat("e_chk_m", "e_chk", "st_check", 1.7, 1.7);
  tracks.e_chk_dim = track("e_chk_m", "color", [key(0, "#ffffff", "linear"), key(SWAP + 0.1, "#ffffff", "ease_in_out_sine"), key(SWAP + 0.35, "#000000")]);
  tracks.e_chk_off = track("e_chk", "position", [key(0, [lx, 0.006, lz], { steps: 1 }), key(SWAP + 0.6, [lx, -80, lz])]);
}
const MEND = 0.84; // final logo: ~4.4 u wide mark
tracks.e_mark_s_dim = track("e_mark_s", "color", [key(0, "#ffffff", "linear"), key(SWAP + 0.2, "#ffffff", "ease_in_out_sine"), key(SWAP + 0.5, "#000000", { steps: 1 }), key(SWAP + 0.8, "#000000")]);
tracks.e_mark_s_off = track("e_mark_s", "position", [key(0, [0, 0.002, 0], { steps: 1 }), key(SWAP + 0.52, [0, -80, 0])]);
tracks.e_mark_m_vis = track("e_mark_m", "opacity", [key(0, 0, "linear"), key(SWAP + 0.25, 0, "ease_in_out_sine"), key(SWAP + 0.6, 1)]);
tracks.e_mark_pos = track("e_mark", "position", [key(0, [HERO[0], -80, HERO[2]], { steps: 1 }), key(SWAP, [HERO[0], YB + 0.05, HERO[2]], "linear"), key(SWAP + 0.25, [HERO[0], YB + 0.05, HERO[2]], "ease_in_out_cubic"), key(SWAP + 1.2, at(0, MZ, 6))]);
tracks.e_mark_rot = track("e_mark", "rotation", [key(0, [0, -3, 0], "linear"), key(SWAP + 0.25, [0, -3, 0], "ease_in_out_cubic"), key(SWAP + 1.2, [0, 0, 0])]);
tracks.e_mark_sc = track("e_mark", "scale", [key(0, [MS0, 1, MS0], "linear"), key(SWAP + 0.25, [MS0, 1, MS0], "ease_in_out_cubic"), key(SWAP + 1.2, [MEND, 1, MEND])]);
// type: each piece rises ~0.4 u and fades up, staggered; the CTA lands last
const rise = (n: string, t: number, layer = 5, dz = 0.42, dur = 0.5) => {
  const bx = CARD[n];
  nodes[`e_${n}`] = { transform: { position: at(bx.x, bx.z + dz, layer) } };
  type(`e_${n}_m`, `e_${n}`, n);
  tracks[`e_${n}_vis`] = track(`e_${n}`, "opacity", [key(0, 0, { steps: 1 }), key(t, 0, "ease_out_cubic"), key(t + dur * 0.8, 1)]);
  tracks[`e_${n}_up`] = track(`e_${n}`, "position", [key(0, at(bx.x, bx.z + dz, layer), "linear"), key(t, at(bx.x, bx.z + dz, layer), "ease_out_cubic"), key(t + dur, at(bx.x, bx.z, layer))]);
};
const TY = SWAP + 1.0; // 11.8 s
rise("vc_tags", TY, 5, 0.25);
[0, 1, 2, 3].forEach((i) => rise(`vc_h${i}`, TY + 0.12 + 0.07 * i, 5, 0.55, 0.55));
rise("vc_sub", TY + 0.5, 5, 0.3);
[0, 1, 2].forEach((i) => rise(`vc_r${i}`, TY + 0.68 + 0.12 * i, 5, 0.3, 0.45));
GRID.hzRows.forEach((z, i) => hline(`e_lr${i}`, z, -6.1, 12.2, TY + 0.74 + 0.12 * i, 1));
const TCTA = TY + 1.12; // 12.92 s: settled by ~13.15, then a 1.85 s hold
{
  const bx = CARD.vc_cta;
  nodes.e_cta = { transform: { position: at(bx.x, bx.z, 7), scale: [0.86, 1, 0.86] } };
  type("e_cta_m", "e_cta", "vc_cta");
  tracks.e_cta_vis = track("e_cta", "opacity", [key(0, 0, { steps: 1 }), key(TCTA, 0, "ease_out_cubic"), key(TCTA + 0.18, 1)]);
  tracks.e_cta_sc = track("e_cta", "scale", [key(0, [0.86, 1, 0.86], "linear"), key(TCTA, [0.86, 1, 0.86], "ease_out_back"), key(TCTA + 0.24, [1, 1, 1])]);
}

// ---------------------------------------------------------------- camera
// focus point on the desk + height; camera sits behind (+z) the focus for a slight tilt
type Cam = { t: number; f: Vec3; h: number; tilt: number; e: Easing };
const cams: Cam[] = [
  { t: 0, f: [-26.1, 0, -7.7], h: 14.5, tilt: 6, e: "ease_in_out_sine" },
  { t: 1.25, f: [-25.5, 0, -7.9], h: 16.5, tilt: 6, e: "ease_in_out_sine" },
  { t: T1, f: [0.6, 0, -5.4], h: 27, tilt: 6, e: "linear" },
  { t: PB0, f: [0.6, 0, 7.0], h: 27, tilt: 6, e: "ease_out_cubic" },
  { t: PB1, f: [0, 0, -4.2], h: 53, tilt: 30, e: "linear" },
  { t: 10.3, f: [0, 0, -4.0], h: 52, tilt: 29, e: "ease_in_cubic" }, // push into the Motion sticker
  { t: 11.05, f: [HERO[0], YB, HERO[2]], h: YB + 17.5, tilt: 0.4, e: "ease_in_out_cubic" },
  { t: 12.0, f: [0, YB, CZ], h: YB + 30.5, tilt: 0.4, e: "ease_in_out_sine" }, // settle on the card
  { t: D, f: [0, YB, CZ], h: YB + 29.8, tilt: 0.4, e: "linear" },
];
tracks.cam_pos = track("$camera", "position", cams.map((c) => key(c.t, [c.f[0], c.h, c.f[2] + c.tilt], c.e)));
tracks.cam_look = track("$camera", "look_at", cams.map((c) => key(c.t, c.f, c.e)));
tracks.e_black_follow = track("e_black", "position", cams.map((c) => key(c.t, [c.f[0], YB, c.f[2] + c.tilt], c.e)));

// ---------------------------------------------------------------- materials
const T = (file: string, size?: number) => ({ src: `${LAUNCH}/${file}`, ...(size ? { size } : {}) });
// Texture budget: 16 ordinary maps (1024 layers) + 2 atlases at 2048 = 18 layers, 19 of the 64 slots.
const textures = {
  wood: T("wood.jpg"), mat: T("mat.jpg"), metal: T("metal.jpg"), dots: T("dots.png"), glow: T("glow.jpg"), mark: T("mark.png"),
  st_donut_back: T("donut-back.png"), sheet_cut: T("sheet-cut.png"), holo: T("holo.png"), lidsweep: T("lid-sweep.png"),
  st_donut_a: T("donut-a.png"), st_donut_b: T("donut-b.png"), st_duck_a: T("duck-a.png"), st_duck_b: T("duck-b.png"), st_fire: T("mark-sticker.png"), st_check: T("check.png"),
  stickers: T("stickers.png", 2048), card_atlas: T("card-atlas.png", 2048),
};
const gloss = { color: "#ffffff", roughness: 0.42, clearcoat: 1, clearcoat_roughness: 0.07, alpha_cutoff: 0.5 } as const;
const heroMat = (n: string): [string, Material] => [n, { ...gloss, map: { texture: n } }];

export const scene = defineScene({
  version: "0.1",
  seed: 12,
  meta: { title: "Motion SDK sticker launch", description: "Three stickers slap onto a laptop: Three.js, Blender, Motion. Pullback, then a push into the Motion mark and a dark end card." },
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [-26.1, 14.5, -1.7], target: [-26.1, 0, -7.7], fov: 34, near: 0.5, far: 400 },
  environment: { background: { solid: "#1a120d" }, reflections: "studio" },
  lighting: {
    lights: {
      key: { directional: { direction: [0.5, -1, 0.4], intensity: 1.6, color: "#ffe8cc", cast_shadows: true } },
      rim: { directional: { direction: [-0.6, -1, -0.5], intensity: 0.35, color: "#ffd2a8" } },
      fill: { ambient: { color: "#ffd9b8", intensity: 0.3 } },
    },
    shadows: { softness: 3.5, strength: 0.55, cascades: 1, distance: 90 },
  },
  post: { msaa: 4, exposure: -0.95, bloom: 0.12, vignette: 0.6, grain: 0.035, grade: { contrast: 1.12, saturation: 1.1, temperature: 0.25 } },
  textures,
  materials: {
    wood: { color: "#ffffff", roughness: 0.7, clearcoat: 0.2, clearcoat_roughness: 0.7, map: { texture: "wood", repeat: [3.5, 3.5] } },
    mat: { color: "#ffffff", roughness: 0.85, map: { texture: "mat" } },
    paper: { color: "#b9b4aa", roughness: 0.92 },
    vblack: { color: "#000000", unlit: true, opacity: 0.99 },
    vsolid: { color: "#000000", unlit: true },
    vplus: { color: "#8a8b90", unlit: true, emissive: "#8a8b90", emissive_intensity: EK },
    vdots: { color: "#ffffff", unlit: true, map: { texture: "dots" } },
    vline: { color: "#55565d", unlit: true, emissive: "#55565d", emissive_intensity: EK },
    // No emissive_map anywhere: it mis-samples next to many other maps. A constant emissive is premultiplied by the
    // map's alpha, so white glyphs (alpha carries the grey level) stay clean and simply get brighter.
    vtext: textMat,
    mark: { color: "#ffffff", unlit: true, opacity: 0.99, map: { texture: "mark" }, emissive: "#ffffff", emissive_intensity: EK },
    glow: { color: "#ffffff", unlit: true, blend: "add", map: { texture: "glow" } },
    backing: { color: "#ffffff", unlit: true, alpha_cutoff: 0.5, map: { texture: "st_donut_back" } },
    sheetcut: { color: "#ffffff", roughness: 0.95, alpha_cutoff: 0.5, map: { texture: "sheet_cut" } },
    alu: { color: "#a3a6a9", metalness: 0.9, roughness: 0.34 },
    lid: { color: "#cdc8c2", metalness: 0.85, roughness: 0.42, map: { texture: "metal" } },
    cream: { color: "#f1e7d8", roughness: 0.55, clearcoat: 0.4, clearcoat_roughness: 0.3 },
    creamedge: { color: "#d9d2c8", roughness: 0.7 },
    ink: { color: "#1a1a1a", unlit: true },
    grey: { color: "#666666", unlit: true },
    mug: { color: "#2f4f6e", roughness: 0.85 },
    coffee: { color: "#2a1a10", roughness: 0.15, clearcoat: 1 },
    pot: { color: "#c8653f", roughness: 0.9 },
    soil: { color: "#3a2a1f", roughness: 1 },
    leaf: { color: "#3f8f3a", roughness: 0.6, sheen: 0.4, sheen_color: "#b8f0a0" },
    leaf2: { color: "#2e7a34", roughness: 0.6, sheen: 0.4, sheen_color: "#b8f0a0" },
    holo: { color: "#ffffff", unlit: true, blend: "add", map: { texture: "holo", flipbook: { columns: 4, rows: 3, fps: 20 } } },
    lidsweep: { color: "#ffffff", unlit: true, blend: "add", map: { texture: "lidsweep", flipbook: { columns: 6, rows: 4, fps: 20 } } },
    shd: { color: "#ffffff", unlit: true, opacity: 0.99, map: { texture: "card_atlas" } },
    stk: { ...gloss, map: { texture: "stickers" } },
    ...Object.fromEntries(["st_donut_a", "st_donut_b", "st_duck_a", "st_duck_b", "st_fire", "st_check"].map(heroMat)),
  },
  nodes,
  timeline: { duration: D, loop: "once", tracks },
});
export default scene;
if (import.meta.main) console.log(JSON.stringify(scene));

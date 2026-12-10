/**
 * HAND-AUTHORED short film (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * "The Lantern Heart": a 37-second short that shows the film toolkit in
 * one place. Original character, sets, textures and story.
 *
 * Logline: a little moss-and-stone figure carries a glowing heart through a
 * night of rain, snow and fog, keeping it lit until the sun comes up.
 *
 * What it shows:
 * - three sequences, each with its own look (`post` on the sequence), and
 *   shots that change it further (depth of field on the subject, grain);
 * - cuts inside a scene, a dip to black between night scenes and a dip to
 *   warm white into the dawn;
 * - time remaps: a half-speed close-up and a speed ramp out of the dip;
 * - weather: rain with splashes over a mirror-wet street, snow, ground mist;
 * - the heart's glow material (fresnel rim, heartbeat pulse) on one smooth
 *   mesh from the modelling kit, shared by every take as a prefab, and a
 *   pink point light that rides with it and lights Moss and the ground;
 * - screen-space occlusion (`post.occlusion`) darkening the creases where
 *   walls meet the pavement, the planks meet the posts and feet meet the
 *   ground;
 * - follow-through and secondary motion: the head settles past each look
 *   (`lag`), the sprout on Moss's cap drags behind every move (`drag`), the
 *   carried heart floats a beat behind his step, the arms rise out of step;
 * - per-scene light rigs: lights ride on empties that sit at the origin
 *   during their scene and far away otherwise, so street lamps only light
 *   the street and one shadow-casting key is the moon at night and a low
 *   sun at dawn;
 * - shot-owned nodes: every shot lists the set and takes it draws, so only
 *   those are drawn and loaded while it plays.
 *
 * Screen direction: every camera looks toward -z, so +x is screen right and
 * Moss always travels left to right, toward the sunrise.
 *
 *   node examples/ts/film-lantern-heart.ts > examples/film-lantern-heart.json
 *   node examples/ts/film-lantern-heart.ts --hq > examples/film-lantern-heart.hq.json
 */
import { drag, lag, type Geometry, type Material, type Node, type Track, type Vec3 } from "@motion-sdk/scene";
import { act, character, dip, film, prop, ramp, set, speed, type FilmShot, type Staging } from "@motion-sdk/scene/film";
import { modelGeometry, pngDataUri, pngRgb, sdBox, sdPlace, sdSphere, sdUnion, smooth, surfaceNets } from "@motion-sdk/scene/model";

// ---------------------------------------------------------------------------
// Small original texture tiles (PNG data URIs), so walls, paving, bark and
// planks read as surfaces instead of flat colour.

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise in 0..1 that tiles every `period` cells. */
function noise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}

function tile(n: number, px: (x: number, y: number) => Vec3): string {
  const rgb = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const c = px(x, y);
      for (let k = 0; k < 3; k++) rgb[(y * n + x) * 3 + k] = Math.max(0, Math.min(255, Math.round(c[k] * 255)));
    }
  return pngDataUri(pngRgb(n, n, rgb));
}

/** Four courses of running-bond brick with mortar joints; `base` is the brick colour. */
function brick(base: Vec3, seed: number): string {
  return tile(64, (x, y) => {
    const row = Math.floor(y / 16);
    const bx = (x + (row % 2) * 16) % 64;
    const joint = y % 16 < 2 || bx % 32 < 2;
    const grit = (noise(x / 4, y / 4, 16, seed + 7) - 0.5) * 0.12;
    if (joint) return [0.56 + grit, 0.54 + grit, 0.5 + grit];
    const k = 0.78 + 0.3 * hash(Math.floor(bx / 32) + row * 3, row, seed) + grit;
    return [base[0] * k, base[1] * k, base[2] * k];
  });
}

/** Square paving slabs with dark joints. */
const paving = (): string =>
  tile(64, (x, y) => {
    if (x % 32 < 2 || y % 32 < 2) return [0.32, 0.32, 0.34];
    const k = 0.78 + 0.16 * hash(Math.floor(x / 32), Math.floor(y / 32), 5) + (noise(x / 3, y / 3, 21, 9) - 0.5) * 0.14;
    return [k, k, k * 1.02];
  });

/** Asphalt: dark tar, pale aggregate grains and worn patches. */
const asphalt = (): string =>
  tile(64, (x, y) => {
    const worn = (noise(x / 16, y / 16, 4, 31) - 0.5) * 0.16;
    const g = hash(x, y, 33);
    const grain = g > 0.9 ? 0.22 : g > 0.75 ? 0.08 : g < 0.12 ? -0.08 : 0;
    const k = 0.5 + worn + grain + (noise(x / 2, y / 2, 32, 35) - 0.5) * 0.1;
    return [k, k, k * 1.03];
  });

/** Ridged bark running along v. */
const bark = (): string =>
  tile(64, (x, y) => {
    const ridge = noise(x / 5, y / 24, 13, 3);
    const crack = noise(x / 3, y / 10, 21, 4) > 0.68 ? 0.45 : 1;
    const k = (0.45 + 0.55 * ridge) * crack;
    return [0.42 * k, 0.32 * k, 0.24 * k];
  });

/** Wood grain running along u. */
const wood = (): string =>
  tile(64, (x, y) => {
    const g = noise(x / 16, y / 2.5, 4, 11);
    const k = 0.72 + 0.28 * Math.sin(g * 9) * 0.5 + 0.14;
    return [0.52 * k, 0.41 * k, 0.25 * k];
  });

/** A sash window: four panes, a mullion cross and a lit interior that is brighter at the top. */
const sash = (): string =>
  tile(32, (x, y) => {
    if (x < 2 || x > 29 || y < 2 || y > 29 || (x >= 15 && x <= 16) || (y >= 14 && y <= 16)) return [0.08, 0.07, 0.06];
    const k = 1 - (y / 32) * 0.35 - (noise(x / 6, y / 6, 6, 2) - 0.5) * 0.2;
    return [k, k * 0.96, k * 0.9];
  });

// ---------------------------------------------------------------------------
// The heart, and Moss who carries it

/**
 * The glowing heart, about 0.34 m wide: two lobes blended into a rounded diamond and meshed as one
 * surface. Built from separate primitives, each part's rim glow would light the seam where it cuts
 * into the next.
 */
function heartShape(): Geometry {
  const c = Math.SQRT1_2;
  const diamond = sdPlace(sdBox([0, 0, 0], [0.1, 0.1, 0.085], 0.06), [c, c, 0, 0, -c, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const f = sdUnion(0.045, sdSphere([-0.0707, 0.0707, 0], 0.1), sdSphere([0.0707, 0.0707, 0], 0.1), diamond);
  return modelGeometry(smooth(surfaceNets(f, { min: [-0.22, -0.2, -0.13], max: [0.22, 0.22, 0.13], voxel: 0.012 }), 3), { quantize: true, name: "heart" });
}

/** The heart: a placement of the `heart` prefab, squashed front to back. */
function heartNodes(parent?: string): Record<string, Node> {
  return { heart: { ...(parent ? { parent } : {}), use: "heart", transform: { scale: [1, 1, 0.78] } } };
}

/** A soft dark disc on the ground under something standing on it. */
const contact = (size: [number, number], parent?: string, y = 0.012): Node => ({
  ...(parent ? { parent } : {}),
  transform: { position: [0, y, 0], rotation: [-90, 0, 0] },
  mesh: { geometry: { plane: { size } }, material: "contact", cast_shadows: false, receive_shadows: false },
});

/** Where the heart sits in Moss's hands, relative to Moss's root. */
const HANDS: Vec3 = [0, 0.68, 0.33];

interface MossTake {
  /** Carries the heart in both hands. */
  heart?: boolean;
  /** Both arms raised, letting the heart go. */
  reach?: boolean;
  /** Head pitch in degrees: positive looks up. */
  look?: number;
}

/** Moss: a small stone figure with a mossy cap and two stubby feet, about 1.25 m tall. `bob` carries the walk. */
const moss = character("moss", (take: MossTake) => {
  const nodes: Record<string, Node> = {
    shadow: contact([0.85, 0.75]),
    bob: {},
    body: { parent: "bob", transform: { position: [0, 0.48, 0], scale: [1, 1, 0.85] }, mesh: { geometry: { capsule: { radius: 0.24, length: 0.4 } }, material: "stone" } },
    head: { parent: "bob", transform: { position: [0, 1.02, 0], rotation: [-(take.look ?? 0), 0, 0] } },
    skull: { parent: "head", mesh: { geometry: { sphere: { radius: 0.23, segments: 32 } }, material: "stone" } },
    cap: { parent: "head", transform: { position: [0, 0.09, -0.01], scale: [1.08, 0.62, 1.08] }, mesh: { geometry: { sphere: { radius: 0.23, segments: 32 } }, material: "moss" } },
    sprout: { parent: "head", transform: { position: [0.05, 0.25, 0], rotation: [0, 0, -18], scale: [1, 1, 0.35] }, mesh: { geometry: { cone: { radius: 0.05, height: 0.16, segments: 12 } }, material: "moss" } },
  };
  for (const s of [1, -1]) {
    const side = s > 0 ? "l" : "r";
    nodes[`eye_${side}`] = { parent: "head", transform: { position: [0.075 * s, 0.01, 0.2], scale: [0.85, 1.2, 0.6] }, mesh: { geometry: { sphere: { radius: 0.035, segments: 16 } }, material: "eye", cast_shadows: false } };
    nodes[`foot_${side}`] = { transform: { position: [0.11 * s, 0.045, 0.03], scale: [1, 0.5, 1.45] }, mesh: { geometry: { sphere: { radius: 0.085, segments: 16 } }, material: "stone" } };
    // Arms cradle the heart, reach up to let it go, or hang at the sides.
    const arm = take.heart
      ? { position: [0.17 * s, 0.7, 0.14] as Vec3, rotation: [-72, 0, 24 * s] as Vec3 }
      : take.reach
        ? { position: [0.36 * s, 0.9, 0.06] as Vec3, rotation: [-14, 0, -66 * s] as Vec3 }
        : { position: [0.27 * s, 0.62, 0] as Vec3, rotation: [0, 0, 12 * s] as Vec3 };
    nodes[`arm_${side}`] = { parent: "bob", transform: arm, mesh: { geometry: { capsule: { radius: 0.065, length: 0.2 } }, material: "stone" } };
  }
  // The heart turns its face toward the camera side of the street (+z) while Moss walks screen right.
  if (take.heart) nodes.heart = { ...heartNodes("bob").heart, transform: { position: HANDS, rotation: [0, -75, 0], scale: [1, 1, 0.78] } };
  return nodes;
});

/** The heart on its own, once Moss lets it rise. */
const heart = prop("heart", () => heartNodes());

type Ease = "linear" | "ease_in_out_sine" | "ease_in_sine" | "ease_out_sine";

/**
 * A walk for `duration` seconds at `speed` m/s, `rate` steps a second: each planted foot slides back under
 * the body as fast as the body travels (so it reads as stepping, not gliding), the other swings forward
 * lifted; the body bobs on each step, leans in and sways over the planted foot. `stop` ends at rest.
 */
function walk(duration: number, speed: number, { rate = 3, stop = true } = {}): Record<string, Track> {
  const dt = 1 / (rate * 2);
  const n = Math.round(duration / dt);
  const stride = speed / (2 * rate);
  const keys = <T>(f: (k: number) => T, ease: (k: number) => Ease = () => "ease_in_out_sine") =>
    Array.from({ length: n + 1 }, (_, k) => ({ t: +(k * dt).toFixed(4), value: stop && k === n ? f(-1) : f(k), easing: ease(k) }));
  // Stopping, the body carries on forward, rocks back past upright and settles.
  const end = n * dt;
  const settle = stop
    ? [
        { t: +(end + 0.2).toFixed(4), value: [-1.5, 0, 0] as Vec3, easing: "ease_in_out_sine" as const },
        { t: +(end + 0.42).toFixed(4), value: [0, 0, 0] as Vec3, easing: "ease_in_out_sine" as const },
      ]
    : [];
  // Phases: heel down in front, under the body, toe off behind, swinging through lifted.
  const foot = (x: number, phase: number) => ({
    at: (k: number): Vec3 => {
      if (k < 0) return [x, 0.045, 0.03];
      const p = (k + phase) % 4;
      return [x, p === 3 ? 0.115 : 0.045, +(0.03 + [stride, 0, -stride, 0][p]).toFixed(4)];
    },
    ease: (k: number): Ease => ((k + phase) % 4 < 2 ? "linear" : "ease_in_out_sine"),
  });
  const l = foot(0.11, 0);
  const r = foot(-0.11, 2);
  return {
    bob: { target: "moss/bob", property: "position", keyframes: keys((k): Vec3 => [0, k >= 0 && k % 2 ? 0.055 : 0, 0]) },
    sway: { target: "moss/bob", property: "rotation", keyframes: [...keys((k): Vec3 => (k < 0 ? [8, 0, 0] : [5, 0, [0, -4, 0, 4][k % 4]])), ...settle] },
    foot_l: { target: "moss/foot_l", property: "position", keyframes: keys(l.at, l.ease) },
    foot_r: { target: "moss/foot_r", property: "position", keyframes: keys(r.at, r.ease) },
  };
}

// ---------------------------------------------------------------------------
// Sets

const HIDE: Vec3 = [0, -5000, 0];

/** Sky dome: an unlit sphere the camera sits inside, its gradient running from nadir to zenith. */
const dome = (material: string): Node => ({
  mesh: { geometry: { sphere: { radius: 90, segments: 32 } }, material, cast_shadows: false, receive_shadows: false },
});

/** One terraced house on the far side of the street: brick or plaster body, trim, sash windows, a door. */
interface House {
  x: number;
  w: number;
  h: number;
  wall: string;
  lit: string;
  shop?: boolean;
  chimney?: boolean;
}
const HOUSES: House[] = [
  { x: -26, w: 5.6, h: 9.2, wall: "brick_red", lit: "window_dim" },
  { x: -20.6, w: 5.2, h: 7.4, wall: "plaster_blue", lit: "window_warm", chimney: true },
  { x: -15.3, w: 5.4, h: 10.2, wall: "brick_brown", lit: "window_dark" },
  { x: -9.9, w: 5.4, h: 8, wall: "brick_red", lit: "window_warm", shop: true },
  { x: -4.6, w: 5.2, h: 9.6, wall: "plaster_cream", lit: "window_dim", chimney: true },
  { x: 0.7, w: 5.4, h: 7.2, wall: "brick_brown", lit: "window_warm" },
  { x: 6, w: 5.2, h: 10, wall: "brick_red", lit: "window_cool", shop: true },
  { x: 11.3, w: 5.4, h: 8.4, wall: "plaster_blue", lit: "window_warm", chimney: true },
  { x: 16.6, w: 5.2, h: 9.4, wall: "brick_brown", lit: "window_dim" },
  { x: 21.9, w: 5.4, h: 7.8, wall: "brick_red", lit: "window_warm" },
  { x: 27.2, w: 5.2, h: 9, wall: "plaster_cream", lit: "window_dark" },
];
const FACADE = -7;
const SKYLINE = [14, 19, 11, 23, 16, 12, 21, 15, 18, 13, 20].map((h, i) => ({ x: -36 + i * 7.4, z: -30 - (i % 3) * 3, w: 7 + (i % 2) * 2, h }));
const LAMPS = [-6, 0.6, 7.2];

/** Brick materials need their map tiled to each wall's size (box faces span 0..1 in uv). */
const brickMaterials: Record<string, Material> = {};
function wallMaterial(h: House): string {
  if (!h.wall.startsWith("brick")) return h.wall;
  const repeat: [number, number] = [Math.round(h.w / 0.45), Math.round(h.h / 0.3)];
  const id = `${h.wall}_${repeat[0]}x${repeat[1]}`;
  brickMaterials[id] = { color: "#ffffff", roughness: 0.92, map: { texture: h.wall, repeat } };
  return id;
}

function houseNodes(h: House, i: number): Record<string, Node> {
  const id = `street_house${i}`;
  const front = FACADE + 0.02;
  const cols = Math.floor((h.w - 0.6) / 1.3);
  const rows = Math.max(1, Math.floor((h.h - 3.6) / 2.6));
  const y0 = 3.3 + 1.3 + ((rows - 1) * 2.6) / 2;
  const grid = (z: number, size: Vec3, material: string, dy = 0): Node => ({
    parent: id,
    transform: { position: [0, y0 + dy, z] },
    mesh: { geometry: { box: { size } }, material, cast_shadows: false, instances: { grid: { count: [cols, rows, 1], spacing: [1.3, 2.6, 1] } } },
  });
  const nodes: Record<string, Node> = {
    [id]: { transform: { position: [h.x, 0, 0] } },
    [`${id}_body`]: { parent: id, transform: { position: [0, h.h / 2, FACADE - 2] }, mesh: { geometry: { box: { size: [h.w, h.h, 4] } }, material: wallMaterial(h) } },
    [`${id}_cornice`]: { parent: id, transform: { position: [0, h.h - 0.3, front + 0.12] }, mesh: { geometry: { box: { size: [h.w + 0.2, 0.32, 0.3] } }, material: "trim" } },
    [`${id}_parapet`]: { parent: id, transform: { position: [0, h.h + 0.25, FACADE - 2] }, mesh: { geometry: { box: { size: [h.w + 0.05, 0.5, 4.05] } }, material: "slate" } },
    [`${id}_band`]: { parent: id, transform: { position: [0, 3.15, front + 0.06] }, mesh: { geometry: { box: { size: [h.w + 0.05, 0.18, 0.16] } }, material: "trim" } },
    [`${id}_frames`]: grid(front + 0.01, [0.86, 1.36, 0.08], "frame"),
    [`${id}_glass`]: grid(front + 0.04, [0.7, 1.2, 0.04], h.lit),
    [`${id}_sills`]: grid(front + 0.1, [1, 0.08, 0.2], "trim", -0.72),
    [`${id}_door`]: { parent: id, transform: { position: [h.w * 0.28, 1.2, front + 0.02] }, mesh: { geometry: { box: { size: [1.05, 2.1, 0.08] } }, material: "door" } },
    [`${id}_step`]: { parent: id, transform: { position: [h.w * 0.28, 0.2, front + 0.25] }, mesh: { geometry: { box: { size: [1.4, 0.12, 0.5] } }, material: "trim" } },
    [`${id}_fanlight`]: { parent: id, transform: { position: [h.w * 0.28, 2.5, front + 0.03] }, mesh: { geometry: { box: { size: [0.9, 0.36, 0.04] } }, material: "window_warm", cast_shadows: false } },
    [`${id}_pipe`]: { parent: id, transform: { position: [h.w / 2 - 0.08, h.h / 2, front + 0.08] }, mesh: { geometry: { cylinder: { radius: 0.045, height: h.h, segments: 8 } }, material: "iron" } },
  };
  if (h.shop) {
    nodes[`${id}_shop`] = { parent: id, transform: { position: [-h.w * 0.16, 1.45, front + 0.04] }, mesh: { geometry: { box: { size: [h.w * 0.5, 1.7, 0.05] } }, material: "window_shop", cast_shadows: false } };
    nodes[`${id}_awning`] = { parent: id, transform: { position: [-h.w * 0.16, 2.75, front + 0.55], rotation: [24, 0, 0] }, mesh: { geometry: { box: { size: [h.w * 0.58, 0.05, 1.15] } }, material: "awning" } };
  } else {
    nodes[`${id}_ground`] = { parent: id, transform: { position: [-h.w * 0.16, 1.5, front + 0.04] }, mesh: { geometry: { box: { size: [h.w * 0.4, 1.3, 0.04] } }, material: h.lit === "window_dark" ? "window_dim" : "window_dark", cast_shadows: false } };
  }
  if (h.chimney) nodes[`${id}_chimney`] = { parent: id, transform: { position: [h.w * 0.3, h.h + 0.9, FACADE - 2.6] }, mesh: { geometry: { box: { size: [0.7, 1.4, 0.7] } }, material: "brick_brown_2x5" } };
  return nodes;
}
brickMaterials.brick_brown_2x5 = { color: "#ffffff", roughness: 0.92, map: { texture: "brick_brown", repeat: [2, 5] } };

/** Rain-filled hollows in the road: a few overlapping ellipses each, so their edges are ragged. */
const PUDDLES = [
  [-5.2, -0.5, 1.1, 0.5, 10], [-3.1, -1.95, 0.75, 0.32, -20], [-1.3, -0.75, 1.4, 0.55, 5], [0.7, -1.85, 0.8, 0.36, 28],
  [1.7, -0.1, 1.2, 0.5, -8], [3.5, -1.5, 0.9, 0.42, 15], [-2.4, 1.0, 1.0, 0.42, -12], [2.9, 1.3, 1.5, 0.62, 6],
  [5.4, -0.7, 1.1, 0.46, -25], [-7.2, -1.6, 1.3, 0.5, 18], [7.6, -1.9, 1.0, 0.4, 4], [-0.2, 1.9, 0.9, 0.36, 22],
  [-9.4, 0.3, 1.6, 0.6, -5], [9.6, 0.5, 1.3, 0.5, 12],
].flatMap(([x, z, rx, rz, turn], i) =>
  [0, 1, 2].map((k) => {
    const s = k === 0 ? 1 : 0.45 + 0.25 * hash(i, k, 41);
    const a = ((turn + 70 * k) * Math.PI) / 180;
    const d = k === 0 ? 0 : rx * 0.75;
    return { position: [+(x + d * Math.cos(a) * (k === 1 ? 1 : -1)).toFixed(3), 0, +(z + d * Math.sin(a) * 0.4).toFixed(3)] as Vec3, rotation: [0, turn + 35 * k, 0] as Vec3, scale: [+(rx * s).toFixed(3), 1, +(rz * s).toFixed(3)] as Vec3 };
  }),
);

/** A street at night: wet tarmac with puddles, a terrace of lit houses, a far skyline, three lamps, rain. */
const street = set("street", {
  street_sky: dome("night_sky"),
  // Below the puddles' mirror clip, so only what stands above the road shows in them.
  street_road: { transform: { position: [0, -0.03, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [90, 60] } }, material: "asphalt" } },
  street_puddles: { mesh: { geometry: { cylinder: { radius: 1, height: 0.004, segments: 32 } }, material: "puddle", cast_shadows: false, instances: { list: PUDDLES } } },
  street_lines: {
    transform: { position: [-27, -0.025, 1.6], rotation: [-90, 0, 0] },
    mesh: { geometry: { plane: { size: [1.6, 0.12] } }, material: "road_line", cast_shadows: false, instances: { array: { count: 19, step: [3, 0, 0] } } },
  },
  street_kerb: { transform: { position: [0, 0.07, -2.6] }, mesh: { geometry: { box: { size: [90, 0.14, 0.3] } }, material: "kerb" } },
  // The rain wets only what is under `street_wet`: the bumped plaster and stone would sparkle.
  street_wet: {},
  // Runs right up to the facades, so the crease where they meet takes occlusion.
  street_pavement: { parent: "street_wet", transform: { position: [0, 0.07, -4.875] }, mesh: { geometry: { box: { size: [90, 0.14, 4.25] } }, material: "pavement" } },
  ...Object.assign({}, ...HOUSES.map(houseNodes)),
  street_skyline: {
    mesh: { geometry: { box: { size: [7, 1, 6] } }, material: "skyline", cast_shadows: false, instances: { list: SKYLINE.map((b) => ({ position: [b.x, b.h / 2, b.z] as Vec3, scale: [b.w / 7, b.h, 1] as Vec3 })) } },
  },
  street_skyline_lights: {
    mesh: {
      geometry: { box: { size: [0.55, 0.75, 0.05] } },
      material: "window_far",
      cast_shadows: false,
      instances: { list: SKYLINE.flatMap((b, i) => Array.from({ length: 4 * Math.floor(b.h / 2.6) }, (_, k) => ({ k, x: b.x - b.w / 2 + 1 + (k % 4) * ((b.w - 2) / 3), y: 2 + Math.floor(k / 4) * 2.6 })).filter(({ k }) => hash(i, k, 21) > 0.62).map(({ x, y }) => ({ position: [x, y, b.z + 3.03] as Vec3 }))) },
    },
  },
  ...Object.fromEntries(
    LAMPS.flatMap((x, i) => [
      [`street_post${i}`, { transform: { position: [x, 1.95, -3.4] }, mesh: { geometry: { cylinder: { radius: 0.06, height: 3.9, segments: 12 } }, material: "iron" } } satisfies Node],
      [`street_base${i}`, { transform: { position: [x, 0.3, -3.4] }, mesh: { geometry: { cylinder: { radius: 0.12, height: 0.45, segments: 12 } }, material: "iron" } } satisfies Node],
      [`street_arm${i}`, { transform: { position: [x, 3.82, -2.8] }, mesh: { geometry: { box: { size: [0.06, 0.06, 1.25] } }, material: "iron" } } satisfies Node],
      [`street_hood${i}`, { transform: { position: [x, 3.82, -2.2] }, mesh: { geometry: { cone: { radius: 0.26, height: 0.22, segments: 16 } }, material: "iron", cast_shadows: false } } satisfies Node],
      [`street_lamp${i}`, { transform: { position: [x, 3.66, -2.2] }, mesh: { geometry: { sphere: { radius: 0.13, segments: 20 } }, material: "lamp", cast_shadows: false } } satisfies Node],
      [`street_lamp_shadow${i}`, { ...contact([0.9, 0.9]), transform: { position: [x, 0.145, -3.4], rotation: [-90, 0, 0] } } satisfies Node],
    ]),
  ),
  street_bollards: {
    transform: { position: [-3.2, 0.5, -2.95] },
    mesh: { geometry: { cylinder: { radius: 0.07, height: 0.75, segments: 10 } }, material: "iron", instances: { array: { count: 3, step: [7.2, 0, 0] } } },
  },
  // Ends just short of the wide cameras, so no streak smears across the lens.
  street_rain: { parent: "street_wet", transform: { position: [0, 0, -2.5] }, weather: { rain: { intensity: 1.2, wind: [1.4, 0, 0.3], area: [26, 9], height: 8, wet: 0.85 } } },
});

/** Snow-laden pines: a bark trunk, three cone tiers and a snow cap on each, instanced over `trees`. */
function pines(prefix: string, trees: { at: Vec3; s: number }[]): Record<string, Node> {
  const tiers = [
    { y: 0.9, r: 1.25, h: 1.7 },
    { y: 1.75, r: 0.95, h: 1.45 },
    { y: 2.5, r: 0.62, h: 1.2 },
  ];
  const list = (y: number) => trees.map(({ at, s }, i) => ({ position: [at[0], at[1] + y * s, at[2]] as Vec3, rotation: [0, i * 37, 0] as Vec3, scale: [s, s, s] as Vec3 }));
  const nodes: Record<string, Node> = {
    [`${prefix}_trunks`]: { mesh: { geometry: { cylinder: { radius: 0.13, height: 1.2, segments: 10 } }, material: "bark", instances: { list: list(0.6) } } },
    [`${prefix}_shadows`]: { mesh: { geometry: { plane: { size: [2.6, 2.6] } }, material: "contact", cast_shadows: false, receive_shadows: false, instances: { list: trees.map(({ at, s }) => ({ position: [at[0], at[1] + 0.015, at[2]] as Vec3, rotation: [-90, 0, 0] as Vec3, scale: [s, s, 1] as Vec3 })) } } },
  };
  tiers.forEach((t, k) => {
    nodes[`${prefix}_tier${k}`] = { mesh: { geometry: { cone: { radius: t.r, height: t.h, segments: 12 } }, material: "pine", instances: { list: list(t.y + t.h / 2) } } };
    nodes[`${prefix}_cap${k}`] = { mesh: { geometry: { cone: { radius: t.r * 0.6, height: t.h * 0.52, segments: 12 } }, material: "snow_cap", cast_shadows: false, instances: { list: list(t.y + t.h * 0.76 + 0.03) } } };
  });
  return nodes;
}

const FAR_PINES = Array.from({ length: 22 }, (_, i) => {
  const x = -24 + i * 2.3 + (hash(i, 1, 8) - 0.5) * 1.4;
  const z = -6 - (i % 3) * 2.4 - hash(i, 2, 8) * 2.5;
  return { at: [x, 0, z] as Vec3, s: 0.95 + hash(i, 3, 8) * 0.7 };
}).filter((t) => Math.abs(t.at[0]) > 2.4 || t.at[2] < -8);
const NEAR_PINES = [
  { at: [-6.2, 0, 3.2] as Vec3, s: 1.3 },
  { at: [-8.6, 0, 1.4] as Vec3, s: 1.1 },
  { at: [6.8, 0, 2.6] as Vec3, s: 1.25 },
  { at: [9.4, 0, 0.6] as Vec3, s: 1.05 },
];

/** A plank footbridge over a dark mirror stream, snowy banks, pines, the moon, snow. */
const bridge = set("bridge", {
  bridge_sky: dome("snow_sky"),
  bridge_moon: { transform: { position: [-38, 44, -66] }, mesh: { geometry: { sphere: { radius: 3.2, segments: 32 } }, material: "moon", cast_shadows: false } },
  bridge_bank_l: { transform: { position: [-16.7, -0.3, 0] }, mesh: { geometry: { box: { size: [30, 0.6, 80] } }, material: "snow" } },
  bridge_bank_r: { transform: { position: [16.7, -0.3, 0] }, mesh: { geometry: { box: { size: [30, 0.6, 80] } }, material: "snow" } },
  bridge_slope_l: { transform: { position: [-1.75, -0.22, 0], rotation: [0, 0, -38] }, mesh: { geometry: { box: { size: [0.7, 0.18, 80] } }, material: "snow" } },
  bridge_slope_r: { transform: { position: [1.75, -0.22, 0], rotation: [0, 0, 38] }, mesh: { geometry: { box: { size: [0.7, 0.18, 80] } }, material: "snow" } },
  bridge_stream: { transform: { position: [0, -0.4, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [4, 80] } }, material: "stream" } },
  bridge_rocks: {
    mesh: {
      geometry: { rounded_box: { size: [0.6, 0.4, 0.5], radius: 0.14 } },
      material: "river_stone",
      instances: { list: [[-1.55, -0.3, 2.6, 0.9], [1.6, -0.28, -2.4, 1.2], [-1.4, -0.32, -4.6, 1.4], [1.5, -0.3, 4.8, 1], [-1.6, -0.3, 7.2, 1.3]].map(([x, y, z, s], i) => ({ position: [x, y, z] as Vec3, rotation: [0, i * 47, i * 9] as Vec3, scale: [s, s, s] as Vec3 })) },
    },
  },
  bridge_drifts: {
    mesh: {
      geometry: { sphere: { radius: 1, segments: 24 } },
      material: "snow",
      instances: { list: [[-4.2, 3.6, 1.8], [-3.4, -2.8, 1.4], [4.6, 3.2, 1.6], [3.8, -3.4, 2], [-7.5, -1.2, 2.2], [8, -0.5, 1.8]].map(([x, z, s]) => ({ position: [x, -0.05, z] as Vec3, scale: [s * 1.4, s * 0.22, s] as Vec3 })) },
    },
  },
  bridge_planks: {
    transform: { position: [-3.375, 0.38, 0] },
    mesh: { geometry: { box: { size: [0.23, 0.08, 1.5] } }, material: "planks", instances: { array: { count: 28, step: [0.25, 0, 0] } } },
  },
  bridge_beams: {
    transform: { position: [0, 0.26, -0.62] },
    mesh: { geometry: { box: { size: [7.2, 0.18, 0.16] } }, material: "planks", instances: { array: { count: 2, step: [0, 0, 1.24] } } },
  },
  bridge_posts: {
    transform: { position: [0, 0.62, 0] },
    mesh: { geometry: { box: { size: [0.09, 0.4, 0.09] } }, material: "planks", instances: { grid: { count: [8, 1, 2], spacing: [0.94, 1, 1.48] } } },
  },
  bridge_rails: {
    transform: { position: [0, 0.8, -0.74] },
    mesh: { geometry: { box: { size: [6.8, 0.05, 0.07] } }, material: "planks", instances: { array: { count: 2, step: [0, 0, 1.48] } } },
  },
  bridge_rail_snow: {
    transform: { position: [0, 0.835, -0.74] },
    mesh: { geometry: { box: { size: [6.8, 0.025, 0.1] } }, material: "snow_cap", cast_shadows: false, instances: { array: { count: 2, step: [0, 0, 1.48] } } },
  },
  bridge_abutments: {
    transform: { position: [-3.6, 0.08, 0] },
    mesh: { geometry: { rounded_box: { size: [0.6, 0.36, 1.8], radius: 0.12 } }, material: "river_stone", instances: { array: { count: 2, step: [7.2, 0, 0] } } },
  },
  ...pines("bridge_pines", [...FAR_PINES, ...NEAR_PINES]),
  // Ends short of the close-up camera, so no flake drifts through the lens.
  bridge_snow: { transform: { position: [0, 0, -3] }, weather: { snow: { intensity: 1.7, wind: [0.45, 0, 0.15], area: [24, 10], height: 7, speed: 0.55, size: 0.055 } } },
});

/** Tufts of grass near the path, four splayed blades each, for scale and for the low sun to rake across. */
const TUFTS = Array.from({ length: 150 }, (_, i) => [-9 + hash(i, 1, 4) * 18, -7 + hash(i, 2, 4) * 11.5, 0.6 + hash(i, 6, 4) * 0.9] as const)
  .filter(([x, z]) => Math.abs(z - 0.4) > 0.5 || x < -4)
  .flatMap(([x, z, h], i) =>
    [0, 1, 2, 3].map((b) => {
      const a = hash(i, b, 9) * 360;
      return { position: [x + Math.sin((a * Math.PI) / 180) * 0.03, 0.12 * h, z + Math.cos((a * Math.PI) / 180) * 0.03] as Vec3, rotation: [12 + hash(i, b, 10) * 14, a, 0] as Vec3, scale: [1, h * (0.7 + 0.4 * hash(i, b, 11)), 1] as Vec3 };
    }),
  );

/** A low field at dawn: a sky dome, the sun's disc, far hills, standing stones, a lone thorn tree, ground mist. */
const field = set("field", {
  field_sky: dome("dawn_sky"),
  field_sun: { transform: { position: [26, 6, -76] }, mesh: { geometry: { sphere: { radius: 3.4, segments: 32 } }, material: "sun", cast_shadows: false } },
  field_ground: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [140, 140] } }, material: "grass" } },
  field_hills: { transform: { position: [0, -0.6, -44] }, mesh: { geometry: { terrain: { size: [170, 40], height: 4.5, scale: 0.035, seed: 5 } }, material: "hills", cast_shadows: false } },
  field_tufts: { mesh: { geometry: { cone: { radius: 0.014, height: 0.26, segments: 3 } }, material: "tuft", cast_shadows: false, instances: { list: TUFTS } } },
  field_stones: {
    mesh: {
      geometry: { rounded_box: { size: [0.7, 1.4, 0.45], radius: 0.12 } },
      material: "standing_stone",
      instances: { list: [[-5.6, -4.4, 0, 1], [-3.4, -6.2, 28, 1.25], [-1.1, -7.4, -14, 0.9], [4.2, -6.6, 18, 1.15], [6.4, -4.2, -24, 0.95]].map(([x, z, r, s]) => ({ position: [x, 0.68 * s, z] as Vec3, rotation: [0, r, (r % 7) - 3] as Vec3, scale: [s, s, s] as Vec3 })) },
    },
  },
  field_stone_shadows: {
    mesh: {
      geometry: { plane: { size: [1.4, 1.1] } },
      material: "contact",
      cast_shadows: false,
      receive_shadows: false,
      instances: { list: [[-5.6, -4.4, 1], [-3.4, -6.2, 1.25], [-1.1, -7.4, 0.9], [4.2, -6.6, 1.15], [6.4, -4.2, 0.95]].map(([x, z, s]) => ({ position: [x, 0.012, z] as Vec3, rotation: [-90, 0, 0] as Vec3, scale: [s, s, 1] as Vec3 })) },
    },
  },
  field_thorn: { transform: { position: [-9.5, 0, -12] } },
  field_thorn_trunk: { parent: "field_thorn", transform: { position: [0, 1.1, 0], rotation: [0, 0, 8] }, mesh: { geometry: { cylinder: { radius: 0.16, height: 2.2, segments: 10 } }, material: "bark" } },
  field_thorn_crown: {
    parent: "field_thorn",
    mesh: { geometry: { sphere: { radius: 1, segments: 16 } }, material: "thorn", instances: { list: Array.from({ length: 14 }, (_, i) => { const a = i * 2.4, r = 0.4 + 0.9 * hash(i, 1, 13), s = 0.45 + 0.4 * hash(i, 2, 13); return { position: [Math.cos(a) * r * 1.4, 2.3 + hash(i, 3, 13) * 1.1, Math.sin(a) * r] as Vec3, rotation: [0, i * 37, 0] as Vec3, scale: [s * 1.3, s * 0.75, s] as Vec3 }; }) } },
  },
  field_thorn_shadow: contact([3.4, 3.4], "field_thorn"),
  field_mist: { transform: { position: [0, 0, -4] }, weather: { fog: { intensity: 0.55, wind: [0.5, 0, 0], area: [40, 24], height: 1.1, color: "#f8d9c2" } } },
});

// ---------------------------------------------------------------------------
// Shots. Moss's root is on the ground; turn 90 faces +x, screen right. Each shot
// starts in the pose the last one ended in, and turns or looks inside the shot.

type Move = { t: number; at: Vec3; turn: number; easing?: Ease };

/** Node ids of a take: `take("street", "walk", "moss", "body")`. */
const take = (scene: string, shot: string, actor: string, node?: string) => `${actor}__${scene}_${shot}${node ? `__${node}` : ""}`;
/** Depth of field on a node of the shot's cast. */
const dof = (focus: string, aperture: number, max_blur = 0.02) => ({ dof: { focus, aperture, max_blur } });
const staging = (moves: Move[]): Staging => ({ at: moves[0].at, turn: moves[0].turn, moves });

/** The heart's world position for Moss at `p` turned `turn` degrees, carrying it. */
const carried = (p: Vec3, turn: number): Vec3 => {
  const a = (turn * Math.PI) / 180;
  return [+(p[0] + HANDS[2] * Math.sin(a)).toFixed(4), +(p[1] + HANDS[1]).toFixed(4), +(p[2] + HANDS[2] * Math.cos(a)).toFixed(4)];
};

/** Per shot, keys in master time for the empty the heart's light rides on; filled in as shots are written. */
const glowShots: { t: number; value: Vec3; easing: Ease }[][] = [];
const starts: Record<string, number> = {};
let clock = 0;
/** Registers a shot; `heart` is where the heart is during it (Moss's moves while he carries it). */
const shot = (scene: string, s: FilmShot, heart: { t: number; at: Vec3; easing?: Ease }[]): FilmShot => {
  starts[`${scene}/${s.name}`] = clock;
  glowShots.push(heart.map((m) => ({ t: +(clock + m.t).toFixed(4), value: m.at, easing: m.easing ?? "linear" })));
  clock += s.duration;
  return s;
};
const hands = (moves: Move[]) => moves.map((m) => ({ t: m.t, at: carried(m.at, m.turn), easing: m.easing }));
/** Head pitch keys (positive looks up) for a shot track; the head settles a little past each look. */
const looks = (keys: [number, number][]): Track =>
  lag(
    {
      target: "moss/head",
      property: "rotation",
      keyframes: keys.map(([t, look]) => ({ t, value: [-look, 0, 0] as Vec3, easing: "ease_in_out_sine" as const })),
    },
    { delay: 0, overshoot: 0.12 },
  );
const EYE: Vec3 = [0.85, 1.2, 0.6];
/** Both eyes shut and open again at each time. */
const blinks = (...at: number[]): Record<string, Track> =>
  Object.fromEntries(
    ["l", "r"].map((side) => [
      `blink_${side}`,
      {
        target: `moss/eye_${side}`,
        property: "scale",
        keyframes: at.flatMap((t) => [
          { t, value: EYE, easing: "ease_in_sine" as const },
          { t: +(t + 0.06).toFixed(3), value: [0.85, 0.12, 0.6] as Vec3, easing: "ease_out_sine" as const },
          { t: +(t + 0.17).toFixed(3), value: EYE },
        ]),
      } satisfies Track,
    ]),
  );
/**
 * Secondary motion on a shot's tracks: the sprout drags behind the head's look (or the walk's sway)
 * and springs back, and a carried heart floats a beat behind each step.
 */
const alive = (tracks: Record<string, Track>, carrying = true): Record<string, Track> => {
  const lead = tracks.look ?? tracks.sway;
  return {
    ...tracks,
    ...(lead ? { sprout: drag(lead, { target: "moss/sprout", rest: [0, 0, -18], amount: tracks.look ? 0.45 : 1.2 }) } : {}),
    ...(carrying && tracks.bob ? { float: lag(tracks.bob, { target: "moss/heart", delay: 0.06, scale: -0.35, offset: HANDS, overshoot: 0.3 }) } : {}),
  };
};

const STREET: Vec3 = [0.2, 0, -1.3];
const WALK: Move[] = [
  { t: 0, at: [-4.2, 0, -1.3], turn: 90, easing: "linear" },
  { t: 4, at: [-0.12, 0, -1.3], turn: 90, easing: "ease_out_sine" },
  { t: 4.5, at: STREET, turn: 90 },
];
// The half-speed close-up runs 1.5 s of action over 3 s.
const TURN_TO_HEART: Move[] = [
  { t: 0, at: STREET, turn: 90, easing: "ease_in_out_sine" },
  { t: 1, at: STREET, turn: 45 },
];
const LOOK_UP: Move[] = [
  { t: 0, at: STREET, turn: 45, easing: "ease_in_out_sine" },
  { t: 1.6, at: STREET, turn: 72 },
];
const CROSS: Move[] = [
  { t: 0, at: [-2.7, 0.42, 0], turn: 90, easing: "linear" },
  { t: 4, at: [1.3, 0.42, 0], turn: 90 },
];
const BRIDGE: Vec3 = [1.94, 0.42, 0];
const PAUSE: Move[] = [
  { t: 0, at: [1.3, 0.42, 0], turn: 90, easing: "ease_out_sine" },
  { t: 1, at: BRIDGE, turn: 90 },
];
const TURN_ON_BRIDGE: Move[] = [
  { t: 0, at: BRIDGE, turn: 90, easing: "ease_in_out_sine" },
  { t: 1, at: BRIDGE, turn: 58 },
];
const FIELD: Vec3 = [-0.1, 0, 0.4];
const DAWN: Move[] = [
  { t: 0, at: [-3.4, 0, 0.4], turn: 90, easing: "linear" },
  { t: 3.5, at: [-0.37, 0, 0.4], turn: 90, easing: "ease_out_sine" },
  { t: 4, at: FIELD, turn: 90 },
];
const OFFER: Move[] = [
  { t: 0, at: FIELD, turn: 90, easing: "ease_in_out_sine" },
  { t: 0.5, at: FIELD, turn: 90, easing: "ease_in_out_sine" },
  { t: 1.6, at: FIELD, turn: 74 },
];
const RELEASE: Move[] = [
  { t: 0, at: FIELD, turn: 74, easing: "ease_in_out_sine" },
  { t: 0.6, at: FIELD, turn: 74, easing: "ease_in_out_sine" },
  { t: 1.8, at: FIELD, turn: 64 },
];
/** How far Moss lifts the heart in his hands before he lets it go. */
const RAISE: Vec3 = [0, 0.06, 0];
const plus = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => +(v + b[i]).toFixed(4)) as Vec3;
const HELD = plus(carried(FIELD, 74), RAISE);
// The heart's flight over three shots: out of his hands, past his face, up into the morning. Each
// shot leaves it at the speed the next one takes it up (an ease in, a straight run, an ease out).
const ALOFT: Vec3 = [0.3, 1.95, 0.5];
const HIGH: Vec3 = [0.75, 3.85, -0.35];
const RISE = [
  { t: 0, at: HELD, easing: "linear" as const },
  { t: 0.5, at: HELD, easing: "ease_in_sine" as const },
  { t: 3.5, at: ALOFT },
];
const SOAR = [
  { t: 0, at: ALOFT, easing: "linear" as const },
  { t: 3, at: HIGH },
];
const SHINE = [
  { t: 0, at: HIGH, easing: "ease_out_sine" as const },
  { t: 4.5, at: [1.15, 5.66, -1.3] as Vec3 },
];
/** The heart floats as it rises: a slow bob, and a turn toward the light. */
const hover = (duration: number, turn: [number, number]): Record<string, Track> => ({
  bob: {
    target: "heart/heart",
    property: "position",
    keyframes: Array.from({ length: Math.floor(duration / 0.6) + 1 }, (_, i) => ({ t: +(i * 0.6).toFixed(2), value: [0, i % 2 ? 0.025 : -0.015, 0] as Vec3, easing: "ease_in_out_sine" as const })),
  },
  turn: {
    target: "heart/heart",
    property: "rotation",
    keyframes: [
      { t: 0, value: [0, turn[0], 0], easing: "ease_in_out_sine" },
      { t: duration, value: [0, turn[1], 0] },
    ],
  },
});
/** Arms from cradling the heart to a wide V as it lifts away; the right follows the left a beat late and both overshoot. */
const ARMS_UP = (side: "l" | "r"): Record<string, Track> => {
  const s = side === "l" ? 1 : -1;
  const keys = (from: Vec3, mid: Vec3, to: Vec3) => [
    { t: 0.3, value: from, easing: "ease_in_out_sine" as const },
    { t: 0.85, value: mid, easing: "ease_in_out_sine" as const },
    { t: 1.5, value: to },
  ];
  const out = { delay: side === "l" ? 0 : 0.12, overshoot: 0.15 };
  return {
    [`arm_${side}_at`]: lag({ target: `moss/arm_${side}`, property: "position", keyframes: keys(plus([0.17 * s, 0.7, 0.14], RAISE), [0.27 * s, 0.82, 0.16], [0.36 * s, 0.9, 0.06]) }, out),
    [`arm_${side}_turn`]: lag({ target: `moss/arm_${side}`, property: "rotation", keyframes: keys([-72, 0, 24 * s], [-60, 0, -14 * s], [-14, 0, -66 * s]) }, out),
  };
};
/** Moss lifts the heart a little in both hands, as if to show it the sun. */
const OFFER_UP: Record<string, Track> = {
  lift: { target: "moss/heart", property: "position", keyframes: [{ t: 1.6, value: HANDS, easing: "ease_in_out_sine" }, { t: 2.5, value: plus(HANDS, RAISE) }] },
  ...Object.fromEntries(
    (["l", "r"] as const).map((side) => {
      const s = side === "l" ? 1 : -1;
      return [`arm_${side}_up`, { target: `moss/arm_${side}`, property: "position", keyframes: [{ t: 1.6, value: [0.17 * s, 0.7, 0.14], easing: "ease_in_out_sine" }, { t: 2.5, value: plus([0.17 * s, 0.7, 0.14], RAISE) }] } satisfies Track];
    }),
  ),
};
/** Arms from the V down to an open, easy reach while the heart climbs away. */
const ARMS_DOWN = (side: "l" | "r"): Record<string, Track> => {
  const s = side === "l" ? 1 : -1;
  const out = { delay: side === "l" ? 0.12 : 0, overshoot: 0.1 };
  const keys = (from: Vec3, to: Vec3) => [
    { t: 0.8, value: from, easing: "ease_in_out_sine" as const },
    { t: 2.8, value: to },
  ];
  return {
    [`arm_${side}_at`]: lag({ target: `moss/arm_${side}`, property: "position", keyframes: keys([0.36 * s, 0.9, 0.06], [0.31 * s, 0.76, 0.08]) }, out),
    [`arm_${side}_turn`]: lag({ target: `moss/arm_${side}`, property: "rotation", keyframes: keys([-14, 0, -66 * s], [-8, 0, -36 * s]) }, out),
  };
};

const streetShots = [
  shot("street", {
    name: "walk", duration: 5,
    note: "Wide, tracking right: Moss walks the wet street through the lamp pools, the heart the only warm thing in the rain.",
    post: dof(take("street", "walk", "moss", "body"), 1.4, 0.008),
    camera: { position: [-4.4, 1.25, 3.0], target: [-3.4, 0.75, -1.3], focal_length: 30 },
    to: { position: [-0.2, 1.2, 2.8], target: [0.3, 0.72, -1.3], focal_length: 30 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { heart: true, look: -6 }, staging(WALK))],
    tracks: alive(walk(4.5, 1.02)),
    beats: [{ name: "rain", at: 0.5, caption: "It rained all night." }],
  }, hands(WALK)),
  shot("street", {
    name: "heart", duration: 3,
    note: "Close on the heart at half speed, arcing round as Moss turns to us and bows his head over it; its pink light warms his face.",
    remap: speed(0.5),
    post: dof(take("street", "heart", "moss", "heart"), 3.2, 0.025),
    camera: { position: [1.95, 0.9, 1.0], target: [0.42, 0.86, -1.1], focal_length: 46 },
    to: { position: [0.65, 1.04, 0.5], target: [0.34, 0.92, -1.1], focal_length: 56 },
    easing: "ease_out_sine",
    cast: [act(moss, { heart: true, look: -6 }, staging(TURN_TO_HEART))],
    tracks: alive({ look: looks([[0, -6], [1.2, -16]]), ...blinks(1.25) }),
    beats: [{ name: "keep", at: 1, caption: "Moss kept the little heart warm." }],
  }, hands(TURN_TO_HEART)),
  shot("street", {
    name: "look", duration: 2.5,
    note: "Craning up from the gutter: Moss under the lamp lifts his head into the rain, the street mirrored in the puddles at his feet.",
    post: { ...dof(take("street", "look", "moss", "head"), 1.2, 0.01), grain: 0.06, vignette: 0.45 },
    camera: { position: [2.9, 0.22, 2.9], target: [0.4, 1.45, -1.8], focal_length: 22 },
    to: { position: [2.05, 0.82, 2.15], target: [0.3, 1.85, -1.8], focal_length: 24 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { heart: true, look: -16 }, staging(LOOK_UP))],
    tracks: alive({ look: looks([[0.2, -16], [1.9, 28]]) }),
  }, hands(LOOK_UP)),
];

const bridgeShots = [
  shot("bridge", {
    name: "cross", duration: 4,
    note: "The rain turns to snow. Wide from the near bank, tracking: Moss crosses the footbridge left to right under the moon.",
    transition: dip("#000000", 1.2, 0.2),
    post: dof(take("bridge", "cross", "moss", "body"), 1.2, 0.008),
    camera: { position: [-2.6, 1.45, 5.2], target: [-1.6, 0.95, 0], focal_length: 32 },
    to: { position: [1.0, 1.35, 4.8], target: [1.2, 0.95, 0], focal_length: 32 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { heart: true }, staging(CROSS))],
    tracks: alive(walk(4, 1, { stop: false })),
    beats: [{ name: "snow", at: 0.6, caption: "Then it snowed." }],
  }, hands(CROSS)),
  shot("bridge", {
    name: "pause", duration: 2,
    note: "Medium from the far bank, drifting in: Moss slows mid-bridge as the snow thickens and lifts his head to it.",
    post: dof(take("bridge", "pause", "moss", "body"), 2, 0.015),
    camera: { position: [3.9, 1.12, 3.4], target: [1.5, 0.95, 0], focal_length: 34 },
    to: { position: [3.45, 1.16, 3.05], target: [1.95, 1.0, 0], focal_length: 37 },
    easing: "ease_out_sine",
    cast: [act(moss, { heart: true }, staging(PAUSE))],
    tracks: alive({ ...walk(1, 0.64), look: looks([[0.8, 0], [1.8, 14]]) }),
  }, hands(PAUSE)),
  shot("bridge", {
    name: "close", duration: 2.5,
    note: "Close from ahead of him on the far bank, a new angle as he turns: Moss brings the heart round toward us and looks down at it, still beating, flakes settling past.",
    post: dof(take("bridge", "close", "moss", "heart"), 2, 0.012),
    camera: { position: [4.05, 1.42, 1.0], target: [1.94, 1.27, 0.05], focal_length: 48 },
    to: { position: [3.8, 1.4, 0.92], target: [1.94, 1.25, 0.05], focal_length: 50 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { heart: true, look: 14 }, staging(TURN_ON_BRIDGE))],
    tracks: alive({
      look: looks([[0, 14], [1.2, -16]]),
      ...blinks(1.7),
      show: lag({ target: "moss/heart", property: "rotation", keyframes: [{ t: 0.2, value: [0, -75, 0], easing: "ease_in_out_sine" }, { t: 1.4, value: [0, -8, 0] }] }, { delay: 0, overshoot: 0.15 }),
    }),
  }, hands(TURN_ON_BRIDGE)),
];

// The climax takes four shots, each from a new side: Moss stops and offers the heart up, lets it go,
// we climb with it, and a wide hold leaves him small under it as it shines.
const fieldShots = [
  shot("field", {
    name: "sunrise", duration: 4,
    note: "Dip to warm white: dawn. Low, tracking with Moss as he walks toward the sun, racing out of the dip and settling, long shadows reaching back.",
    transition: dip("#fff4e6", 1.4),
    remap: ramp([[0, 0], [1.2, 2, "ease_out_sine"], [4, 4]]),
    post: dof(take("field", "sunrise", "moss", "body"), 1.2, 0.008),
    camera: { position: [-3.9, 0.9, 4.4], target: [-3.31, 1.15, -4], focal_length: 28 },
    to: { position: [-0.2, 0.85, 4.2], target: [0.37, 1.2, -4], focal_length: 28 },
    cast: [act(moss, { heart: true, look: 6 }, staging(DAWN))],
    tracks: alive(walk(3.6, 0.86)),
    beats: [{ name: "dawn", at: 1.2, caption: "And then the sun came up." }],
  }, hands(DAWN)),
  shot("field", {
    name: "offer", duration: 3,
    note: "Close from ahead of him, the sun on his face: Moss turns to us, looks down at the heart a last time, then lifts it a little toward the light.",
    post: dof(take("field", "offer", "moss", "heart"), 2.2, 0.014),
    camera: { position: [1.75, 1.05, 1.95], target: [0.12, 1.02, 0.45], focal_length: 45 },
    to: { position: [1.6, 1.05, 1.82], target: [0.12, 1.04, 0.45], focal_length: 47 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { heart: true, look: 6 }, staging(OFFER))],
    tracks: alive({ look: looks([[0.2, 6], [1.1, -14], [1.9, -14], [2.8, 8]]), ...blinks(0.5, 2.05), ...OFFER_UP }, false),
  }, [...hands(OFFER).slice(0, -1), { ...hands(OFFER)[OFFER.length - 1], easing: "ease_in_out_sine" }, { t: 2.5, at: HELD }]),
  shot("field", {
    name: "lift", duration: 3.5,
    note: "Full figure against the sunrise: Moss opens his arms and the heart rises out of his hands, glowing on its own, as he tips his face up to follow it.",
    post: dof(take("field", "lift", "heart", "heart"), 1.8, 0.012),
    camera: { position: [0.05, 0.86, 5.0], target: [0.45, 1.15, 0.4], focal_length: 37 },
    to: { position: [0.05, 0.9, 4.7], target: [0.45, 1.25, 0.4], focal_length: 37 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { reach: true, look: 8 }, staging(RELEASE)), act(heart, undefined, { at: RISE[0].at, moves: RISE })],
    tracks: {
      ...alive({ look: looks([[0.5, 8], [2.4, 34]]) }, false),
      ...ARMS_UP("l"),
      ...ARMS_UP("r"),
      rise: {
        target: "moss/bob",
        property: "position",
        keyframes: [
          { t: 0.6, value: [0, 0, 0], easing: "ease_in_out_sine" },
          { t: 1.4, value: [0, 0.04, 0], easing: "ease_in_out_sine" },
          { t: 2.4, value: [0, 0, 0] },
        ],
      },
      ...hover(3.5, [-1, 15]),
    },
    beats: [{ name: "go", at: 0.8, caption: "So Moss let it go." }],
  }, RISE),
  shot("field", {
    name: "soar", duration: 3,
    note: "Close on the heart alone from a new side, the camera rising with it: it climbs into the morning sky over the thorn tree, beating.",
    post: dof(take("field", "soar", "heart", "heart"), 2, 0.012),
    camera: { position: [1.6, 1.75, 1.9], target: [0.3, 1.95, 0.5], focal_length: 40 },
    to: { position: [2.05, 3.55, 1.0], target: [0.75, 3.85, -0.35], focal_length: 40 },
    cast: [act(heart, undefined, { at: SOAR[0].at, moves: SOAR })],
    tracks: hover(3, [15, 30]),
  }, SOAR),
  shot("field", {
    name: "shine", duration: 4.5,
    note: "Wide and held: Moss small in the field, arms easing down, the heart a pink spark high in the dawn beside the sun.",
    post: dof(take("field", "shine", "heart", "heart"), 0.8, 0.006),
    camera: { position: [1.8, 1.0, 9.0], target: [0.8, 2.6, -2], focal_length: 30 },
    to: { position: [1.65, 1.02, 8.8], target: [0.85, 2.75, -2], focal_length: 30 },
    easing: "ease_in_out_sine",
    cast: [act(moss, { reach: true, look: 34 }, { at: FIELD, turn: 64 }), act(heart, undefined, { at: SHINE[0].at, moves: SHINE })],
    tracks: { ...alive({ look: looks([[0.6, 34], [3.4, 26]]) }, false), ...ARMS_DOWN("l"), ...ARMS_DOWN("r"), ...hover(4.5, [30, 40]) },
    beats: [{ name: "shine", at: 1.2, caption: "Now it could shine on its own." }],
  }, SHINE),
];

// ---------------------------------------------------------------------------
// Lights. One shadow-casting key spot rides on `key_rig`, which jumps to each
// scene's moon or sun; lamps and the dawn warmth ride on per-scene rigs.

/** Rig rotation (degrees, XYZ) that turns the rig's -z toward `d`. */
function aim(d: Vec3): Vec3 {
  const l = Math.hypot(...d);
  const [x, y, z] = d.map((v) => v / l);
  const b = Math.asin(-x);
  const a = Math.atan2(y, -z);
  return [+((a * 180) / Math.PI).toFixed(3), +((b * 180) / Math.PI).toFixed(3), 0];
}
/** The key's intensity is fixed for the film, so its distance sets how bright it is: dim moon, bright sun. */
const keyAt = (dir: Vec3, to: Vec3, distance: number): { from: Vec3; to: Vec3 } => {
  const l = Math.hypot(...dir) / distance;
  return { from: dir.map((v, i) => +(to[i] + v / l).toFixed(3)) as Vec3, to };
};
const KEY: Record<string, { from: Vec3; to: Vec3 }> = {
  street: keyAt([-11, 20, 16.5], [0, 0, -2.5], 34),
  bridge: keyAt([-15, 17, -22], [0, 0, 0], 26),
  field: keyAt([14.5, 4.2, -32], [-0.5, 0, 0], 19),
};

const scenes = ["street", "bridge", "field"] as const;
const sceneStart = (s: string) => Math.min(...Object.entries(starts).filter(([k]) => k.startsWith(`${s}/`)).map(([, t]) => t));
const hold = { steps: 1 } as const;
const rigTracks: Record<string, Track> = {
  key_rig_at: { target: "key_rig", property: "position", keyframes: scenes.map((s) => ({ t: sceneStart(s), value: KEY[s].from, easing: hold })) },
  key_rig_aim: { target: "key_rig", property: "rotation", keyframes: scenes.map((s) => ({ t: sceneStart(s), value: aim(KEY[s].to.map((v, i) => v - KEY[s].from[i]) as Vec3), easing: hold })) },
  ...Object.fromEntries(
    scenes.map((s) => [`rig_${s}_at`, { target: `rig_${s}`, property: "position", keyframes: scenes.map((o) => ({ t: sceneStart(o), value: o === s ? ([0, 0, 0] as Vec3) : HIDE, easing: hold })) } satisfies Track]),
  ),
  heart_glow_at: {
    target: "heart_glow",
    property: "position",
    // Eased like the heart inside a shot, then held until the next shot's first key.
    keyframes: glowShots.flatMap((keys) => keys.map((k, i) => (i === keys.length - 1 ? { ...k, easing: hold } : k))),
  },
};

function lanternHeart(hq = false) {
  const short = film({
    title: "The Lantern Heart",
    logline: "A little moss-and-stone figure carries a glowing heart through a night of rain, snow and fog, keeping it lit until the sun comes up.",
    seed: 11,
    canvas: hq ? { width: 1920, height: 1080, fps: 30 } : { width: 1280, height: 720, fps: 30 },
    environment: {
      background: { linear_gradient: { from: "#05070d", to: "#1a2236" } },
      // A dark sky for image-based light, so the lamps, moon, sun and heart do the lighting.
      reflections: "sky",
      sky: { zenith: "#18203a", horizon: "#2e2c3a", ground: "#0e0d10", sun: null, clouds: null, haze: 0 },
      fog: { density: 0.018, color: "#2a2f42", scatter: 0.5 },
    },
    lighting: {
      rig: null,
      shadows: { softness: 2.2, strength: 0.75 },
      lights: {
        fill: { ambient: { intensity: 0.4, color: "#56628a" } },
        heart: { point: { parent: "heart_glow", position: [0, 0, 0], intensity: 2.6, range: 3.2, color: "#ff4f7d" } },
        key: { spot: { parent: "key_rig", position: [0, 0, 0], target: [0, 0, -10], intensity: 150, angle: 30, penumbra: 0.35, color: "#fff0dc", cast_shadows: true } },
        ...Object.fromEntries(
          LAMPS.map((x, i) => [`lamp${i}`, { spot: { parent: "rig_street", position: [x, 3.6, -2.2], target: [x, 0, -3.0], intensity: 60, angle: 32, penumbra: 0.4, color: "#ffc27a" } }]),
        ),
        // Moonlight off the snow: a soft fill from the camera side and a rim from behind keep Moss off the night.
        moon_fill: { spot: { parent: "rig_bridge", position: [5, 3.2, 6.5], target: [1.4, 0.9, 0], intensity: 12, angle: 28, penumbra: 0.8, color: "#a9bce6" } },
        moon_rim: { spot: { parent: "rig_bridge", position: [-1.2, 2.6, -4.5], target: [1.4, 0.95, 0], intensity: 16, angle: 24, penumbra: 0.7, color: "#c6d4ff" } },
        sun_warm: { spot: { parent: "rig_field", position: [-9, 3.2, -12], target: [0, 0.8, 0.4], intensity: 140, angle: 30, penumbra: 0.35, color: "#ffb060" } },
      },
    },
    materials: {
      heart: { color: "#ff6f86", emissive: "#ff2d55", emissive_intensity: 6, roughness: 0.35, glow: { rim: 3, power: 2.6, pulse: { bpm: 66, depth: 0.55 } } },
      stone: { color: "#8c9186", roughness: 0.82, map: { texture: "stone_grain", repeat: [3, 2] } },
      moss: { color: "#5d8c45", roughness: 0.95, sheen: 0.5, sheen_color: "#a7d77f" },
      eye: { color: "#141414", roughness: 0.15, clearcoat: 1 },
      contact: { color: "#000000", unlit: true, opacity: 0.85, map: { texture: "contact_blob" } },
      asphalt: { color: "#5c5e66", roughness: 0.62, clearcoat: 0.4, clearcoat_roughness: 0.42, map: { texture: "asphalt", repeat: [60, 40] } },
      puddle: { color: "#14161b", roughness: 0.1, water: { waves: 0.45, scale: 0.35, speed: 0.2, reflect: 0.75 } },
      road_line: { color: "#b9b4a2", roughness: 0.5 },
      kerb: { color: "#77797e", roughness: 0.75, surface: { pattern: "rock", scale: 0.3, contrast: 0.3, bump: 0.3 } },
      pavement: { color: "#9a9ca3", roughness: 0.6, map: { texture: "paving", repeat: [140, 6.6] } },
      ...brickMaterials,
      plaster_blue: { color: "#55667a", roughness: 0.9, surface: { pattern: "stucco", contrast: 0.35, bump: 0.5 } },
      plaster_cream: { color: "#a48f72", roughness: 0.9, surface: { pattern: "stucco", contrast: 0.35, bump: 0.5 } },
      trim: { color: "#a9a59c", roughness: 0.8 },
      slate: { color: "#2a2d33", roughness: 0.7 },
      frame: { color: "#e2ddd2", roughness: 0.6 },
      door: { color: "#3a2a24", roughness: 0.55, clearcoat: 0.4, map: { texture: "planks", repeat: [1, 4], rotation: 90 } },
      awning: { color: "#2f5a4a", roughness: 0.85 },
      window_warm: { color: "#ffd29a", emissive: "#ffb867", emissive_intensity: 2.4, unlit: true, map: { texture: "sash" }, emissive_map: { texture: "sash" } },
      window_dim: { color: "#8a7458", emissive: "#a8874f", emissive_intensity: 1, unlit: true, map: { texture: "sash" }, emissive_map: { texture: "sash" } },
      window_cool: { color: "#9fb4d8", emissive: "#7f9ee0", emissive_intensity: 1.4, unlit: true, map: { texture: "sash" }, emissive_map: { texture: "sash" } },
      window_dark: { color: "#141820", roughness: 0.1, clearcoat: 1, map: { texture: "sash" } },
      window_shop: { color: "#c9a77c", emissive: "#ffc88a", emissive_intensity: 1.1, unlit: true, map: { texture: "sash", repeat: [3, 1] }, emissive_map: { texture: "sash", repeat: [3, 1] } },
      window_far: { color: "#c9a66e", emissive: "#d9a85e", emissive_intensity: 1.2, unlit: true },
      skyline: { color: "#141824", roughness: 0.9 },
      iron: { color: "#1d1f24", roughness: 0.4, metalness: 0.8 },
      lamp: { color: "#fff1d0", emissive: "#ffd89a", emissive_intensity: 8, unlit: true },
      night_sky: { color: "#ffffff", unlit: true, double_sided: true, map: { texture: "night_gradient" } },
      snow_sky: { color: "#ffffff", unlit: true, double_sided: true, map: { texture: "snow_gradient" } },
      dawn_sky: { color: "#ffffff", unlit: true, double_sided: true, map: { texture: "dawn_gradient" } },
      moon: { color: "#e8eeff", emissive: "#dfe8ff", emissive_intensity: 2.2, unlit: true },
      snow: { color: "#d6deea", roughness: 0.85, sheen: 0.4, surface: { pattern: "noise", scale: 1.2, contrast: 0.2, bump: 0.35, roughness_variation: 0.2 } },
      snow_cap: { color: "#e4eaf4", roughness: 0.85 },
      stream: { color: "#1a2738", roughness: 0.15, water: { waves: 0.25, scale: 1.2, speed: 0.6, reflect: 0.6 } },
      river_stone: { color: "#5b5f66", roughness: 0.85, surface: { pattern: "rock", scale: 0.4, contrast: 0.45, bump: 0.6 } },
      planks: { color: "#ffffff", roughness: 0.8, map: { texture: "planks", repeat: [1, 1] } },
      bark: { color: "#ffffff", roughness: 0.9, map: { texture: "bark", repeat: [2, 2] } },
      pine: { color: "#2a4a3a", roughness: 0.9, surface: { pattern: "noise", scale: 0.35, contrast: 0.45, bump: 0.6 } },
      grass: { color: "#5f7a3c", roughness: 0.95, surface: { pattern: "noise", scale: 0.8, contrast: 0.4, bump: 0.4, roughness_variation: 0.2 } },
      tuft: { color: "#7d9a45", roughness: 0.9, double_sided: true },
      hills: { color: "#4a5560", roughness: 0.95 },
      standing_stone: { color: "#8a877e", roughness: 0.9, surface: { pattern: "rock", scale: 0.5, contrast: 0.5, bump: 0.7 } },
      thorn: { color: "#3d4a2c", roughness: 0.95, surface: { pattern: "noise", scale: 0.25, contrast: 0.5, bump: 0.8 } },
      sun: { color: "#fff0d8", emissive: "#ffc27a", emissive_intensity: 6, unlit: true },
    },
    prefabs: { heart: { nodes: { shape: { mesh: { geometry: heartShape(), material: "heart", cast_shadows: false } } } } },
    // In every shot: the empties the per-scene lights and the heart's light ride on.
    nodes: {
      key_rig: {},
      rig_street: {},
      rig_bridge: {},
      rig_field: {},
      heart_glow: {},
    },
    timeline: { tracks: rigTracks },
    post: {
      tone_mapping: "agx",
      bloom: 0.55,
      bloom_threshold: 1.0,
      bloom_radius: 0.65,
      vignette: 0.25,
      grain: 0.03,
      msaa: 4,
      // Contact darkening in every crease: feet on the ground, walls on the pavement, posts on the planks.
      occlusion: { radius: 0.9, strength: 0.85 },
    },
    sequences: [
      {
        name: "rain",
        act: 1,
        post: { exposure: 0.1, grade: { contrast: 1.08, saturation: 0.9, temperature: -0.1, shadows: "#1e2b4a", highlights: "#ffd7b0", split: 0.3 }, bloom: 0.7, vignette: 0.32 },
        scenes: [{ name: "street", set: street, shots: streetShots }],
      },
      {
        name: "snow",
        act: 2,
        post: { exposure: 0.05, grade: { contrast: 1.06, saturation: 0.7, temperature: -0.22, shadows: "#2b3a5a" }, bloom: 0.6 },
        scenes: [{ name: "bridge", set: bridge, shots: bridgeShots }],
      },
      {
        name: "dawn",
        act: 3,
        post: { exposure: 0.2, grade: { contrast: 1.06, saturation: 1.12, temperature: 0.28, highlights: "#ffd6a0", shadows: "#5a4a4a", split: 0.25 }, bloom: 0.85, mist: 0.2, vignette: 0.22 },
        scenes: [{ name: "field", set: field, shots: fieldShots }],
      },
    ],
    clips: {
      rain: { title: "Rain", from: "street/walk", to: "street/look", formats: { vertical: { preset: "x_9x16", framing: "cover" } } },
    },
    exports: { master: hq ? { preset: "x_16x9", seamless_loop: false, motion_blur: { samples: 3, shutter: 0.35 } } : { preset: "x_16x9", seamless_loop: false } },
  });

  short.scene.textures = {
    brick_red: { src: brick([0.56, 0.27, 0.2], 1) },
    brick_brown: { src: brick([0.45, 0.33, 0.26], 2) },
    paving: { src: paving() },
    asphalt: { src: asphalt() },
    planks: { src: wood() },
    bark: { src: bark() },
    sash: { src: sash() },
    stone_grain: { src: tile(64, (x, y) => { const k = 0.86 + 0.14 * noise(x / 6, y / 6, 11, 6) - (noise(x / 2, y / 2, 32, 7) > 0.8 ? 0.12 : 0); return [k, k, k]; }) },
    contact_blob: { src: "radial-gradient(#000000ff, #000000aa 30%, #00000000 70%)" },
    night_gradient: { src: "linear-gradient(0deg, #141826, #2c2f44 48%, #1f2234 52%, #0b0f1c 64%, #04060c)" },
    snow_gradient: { src: "linear-gradient(0deg, #1c2434, #34405a 49%, #1d2740 54%, #0b1122 68%, #03050c)" },
    dawn_gradient: { src: "linear-gradient(0deg, #6a5a60, #f4b48a 49%, #ffcf9c 50.5%, #f2a59c 54%, #a691b8 62%, #4a5888 80%, #2e3766)" },
  };
  return short;
}

const short = lanternHeart();
export const timeline = short.timeline;
export const scene = short.scene;
/** The same film at 1080p with motion blur, for a final render. */
export const hq = lanternHeart(true).scene;
export default scene;

if (import.meta.main) console.log(JSON.stringify(process.argv.includes("--hq") ? hq : scene, null, 2));

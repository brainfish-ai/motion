/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The stone, sky and flame images were generated with
 * Nano Banana 3, and the soundtrack with Eleven Music (ElevenLabs); see
 * apps/docs/public/showcase/pyramid-torch-walk/LICENSE.md for every prompt.
 *
 * Pyramid torch walk: a first-person walk, holding a torch, from the night
 * desert into the Great Pyramid of Giza and up to the King's Chamber, as it
 * stood in Khufu's reign (4th Dynasty, about 2560 BCE), freshly finished and
 * not yet sealed for the burial.
 *
 * Every room is built here from boxes at its published size, on the real
 * route and in the real order (Wikipedia's "Great Pyramid of Giza", after
 * Petrie 1883, Maragioglio & Rinaldi 1965 and Lehner 1997; 1 royal cubit =
 * 0.5236 m). x is east, y is up, z is north; the origin is the base centre.
 *
 * 1. Outside: 230.3 m base, 146.6 m high, faces at 51.84 degrees, in an
 *    unbroken casing of white Tura limestone. Starlight only (a faint glow on
 *    the casing and sand); the only real light is the torch.
 * 2. The original north entrance, 17 m up the face and 7.3 m east of the
 *    centre line, under its double chevron gable.
 * 3. Descending Passage: 2 cubits (1.05 m) wide, 1.20 m high, down at
 *    26.5 degrees. The walker crouches (eye 0.85 m off the floor).
 * 4. 28 m in, the Ascending Passage opens in the roof: same section, up at
 *    26.1 degrees for 75 cubits (39.3 m). The Descending Passage carries on
 *    down into the dark towards the Subterranean Chamber.
 * 5. The Ascending Passage comes out at the foot of the Grand Gallery,
 *    where the Horizontal Passage (1.05 x 1.17 m) runs level to the Queen's
 *    Chamber under the gallery floor. The gallery: 46.7 m long up the slope,
 *    8.6 m high, 4 cubits (2.09 m) wide at the floor with a 2-cubit gutter
 *    between two 1-cubit ramps with their slots, vertical walls for 2.29 m,
 *    then seven corbelled courses each stepping in about 7.5 cm a side, to
 *    2 cubits at the roof.
 * 6. The Great Step (0.9 m), a low passage (1.11 m high), the Antechamber
 *    (2.95 x 1.65 x 3.8 m) with its granite wainscot, the granite leaf and
 *    three portcullis slots, a second low passage of granite, and the King's
 *    Chamber: red Aswan granite, 20 x 10 cubits (10.47 x 5.23 m), 5.84 m
 *    high, with the granite coffer (2.28 x 0.98 x 1.05 m) at the west end.
 *
 * Choices for "freshly finished, about 2560 BCE":
 * - No robbers' tunnel, no modern lights, rails, steps or graffiti; clean,
 *   sharply dressed stone.
 * - The Ascending Passage is open: the three granite plugs were slid down
 *   from the gallery only when the burial was sealed, so they are left out
 *   (where they waited before that is not known, so they are not shown).
 *   The floor slabs that later bridged the start of the Horizontal Passage
 *   are not in yet, so the walker steps up onto the east ramp there.
 * - The coffer is already in place (it is wider than the passages, so it
 *   went in as the chamber was built); its lid lies beside it on timber
 *   blocks. The three portcullis slabs hang raised in their slots on ropes
 *   over wooden logs, ready to be lowered.
 *
 * Artistic licence, stated honestly:
 * - The chevron gable sits behind the casing in the real pyramid; here it
 *   is shown set into the face around the doorway so you can see it.
 * - The 17 m climb up the smooth casing to the doorway is a glide, and the
 *   walk skips ahead five times with a dip to black (the whole route is
 *   about 130 m; at walking pace it would take two minutes).
 * - Heights of the rooms come from the published lengths and angles, so
 *   they sit within about a metre of Petrie's surveyed levels.
 * - Torch flicker is the light's position jittering (light intensity is not
 *   animatable), plus the flame sprite's flipbook and its glow.
 *
 *   node examples/ts/pyramid-torch-walk.ts > pyramid-torch-walk.json
 *   motion-sdk render pyramid-torch-walk.json --export film
 *   ffmpeg -i pyramid-torch-walk.mp4 -i soundtrack.mp3 -c:v copy -shortest out.mp4
 *
 * The asset paths are site-absolute (/showcase/...): the docs serve them from
 * apps/docs/public. To render with the CLI from the repo root, point them at
 * that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, flipbook, key, track, wiggle, type Material, type Node, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/pyramid-torch-walk";
/** The ElevenLabs score, timed to this walk (58 s). The site plays it in step with the scene. */
export const MUSIC = `${ASSETS}/soundtrack.mp3`;

const DURATION = 58;
const D = Math.PI / 180;
const CUBIT = 0.5236;

// ---------------------------------------------------------------- vectors
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => mul(a, 1 / Math.hypot(...a));
const round = (a: Vec3): Vec3 => [+a[0].toFixed(3), +a[1].toFixed(3), +a[2].toFixed(3)];
/** Unit vector heading south (-z), tilted `deg` degrees up (negative = down). */
const along = (deg: number): Vec3 => [0, Math.sin(deg * D), -Math.cos(deg * D)];
/** Perpendicular "up" for a passage tilted `deg`. */
const perp = (deg: number): Vec3 => [0, Math.cos(deg * D), Math.sin(deg * D)];

// ---------------------------------------------------------------- the plan
const HALF_BASE = 230.33 / 2;
const HEIGHT = 146.6;
const FACE = Math.atan2(HEIGHT, HALF_BASE) / D; // 51.84 degrees
const X = 7.29; // the passages run 7.29 m east of the north-south centre line
const W = 2 * CUBIT; // passage width, 1.05 m
const PH = 1.2; // passage height, square to the floor
const T = 0.3; // thickness of every slab we build with
const DESC = -26.52;
const ASC = 26.1;
const GAL = 26.27;

// The north face as a plane: n . p = HALF_BASE * sin(FACE).
const FACE_N: Vec3 = [0, Math.cos(FACE * D), Math.sin(FACE * D)];
const faceSide = (p: Vec3) => dot(p, FACE_N) - HALF_BASE * Math.sin(FACE * D);
const FACE_UP: Vec3 = [0, Math.sin(FACE * D), -Math.cos(FACE * D)];
const FACE_ORIGIN: Vec3 = [0, 0, HALF_BASE];
/** A point on (or `h` off) the north face, `u` east and `v` up the slope from the base centre. */
const onFace = (u: number, v: number, h = 0): Vec3 => add(add(add(FACE_ORIGIN, [u, 0, 0]), mul(FACE_UP, v)), mul(FACE_N, h));

// Descending Passage: its floor meets the casing 16.97 m up (Petrie).
const ENTRANCE_Y = 16.97;
const E0: Vec3 = [X, ENTRANCE_Y, HALF_BASE - ENTRANCE_Y / Math.tan(FACE * D)];
const dDesc = along(DESC);
const nDesc = perp(DESC);
const descAt = (s: number, h = 0): Vec3 => add(add(E0, mul(dDesc, s)), mul(nDesc, h));
// Where the roof line leaves the casing, so the doorway is cut to fit.
const ROOF_OUT = -faceSide(descAt(0, PH)) / dot(dDesc, FACE_N);
const DOOR_V = ENTRANCE_Y / Math.sin(FACE * D);
const DOOR_TOP_V = (descAt(ROOF_OUT, PH)[1]) / Math.sin(FACE * D);

// Ascending Passage: its floor starts in the Descending Passage roof 28 m in.
const JUNCTION = 28;
const ASC_LEN = 75 * CUBIT;
const F = descAt(JUNCTION, PH);
const dAsc = along(ASC);
const nAsc = perp(ASC);
const ascAt = (s: number, h = 0): Vec3 => add(add(F, mul(dAsc, s)), mul(nAsc, h));
// The opening in the Descending Passage roof, and how far the Ascending
// Passage's walls and roof reach back down to meet it.
const MOUTH = PH / Math.sin((ASC - DESC) * D);
const ASC_TAIL = PH / Math.tan((ASC - DESC) * D);
const A = ascAt(ASC_LEN); // foot of the Grand Gallery
const ASC_HEAD = (PH / Math.cos(ASC * D) - PH) / Math.tan(ASC * D) + 0.05; // roof reaches the gallery's north wall

// Grand Gallery (its own frame tilted GAL, origin at A; heights are vertical, so * cos).
const GAL_LEN = 46.68;
const cosG = Math.cos(GAL * D);
const dGal = along(GAL);
const nGal = perp(GAL);
const galAt = (s: number, h = 0, x = 0): Vec3 => add(add(add(A, [x, 0, 0]), mul(dGal, s)), mul(nGal, h));
const GAL_W = 4 * CUBIT;
const GAL_H = 8.6;
const WALL_H = 2.29;
const STEP_IN = (GAL_W - 2 * CUBIT) / 14; // seven corbels a side
const COURSE = (GAL_H - WALL_H) / 7;
const RAMP_W = CUBIT;
const RAMP_H = 0.6;
const QP_H = 1.17; // Horizontal Passage height
// The gutter floor starts where it clears the Horizontal Passage roof.
const GUTTER_FROM = (QP_H + T / cosG) / Math.sin(GAL * D);

// Great Step, low passages, Antechamber, King's Chamber (all level).
const TOP = galAt(GAL_LEN);
const STEP_H = 0.9;
const FLOOR = TOP[1] + STEP_H;
const STEP_D = 1.55;
const Z_SOUTH = TOP[2] - STEP_D; // gallery south wall
const LOW_H = 1.11;
const AC_N = Z_SOUTH - 1.32;
const AC_LEN = 2.95;
const AC_W = 1.65;
const AC_H = 3.78;
const AC_S = AC_N - AC_LEN;
const KC_N = AC_S - 2.53;
const KC_LEN = 10.47; // east-west
const KC_WID = 5.23; // north-south
const KC_H = 5.84;
const KC_E = X + W / 2 + 0.08;
const KC_W = KC_E - KC_LEN;
const COFFER: Vec3 = [KC_W + 1.5, FLOOR, KC_N - KC_WID / 2];

// ---------------------------------------------------------------- materials
// One material per tiling, so every block stays its true size: the stone
// images are 1.5 m blocks (limestone, 4.5 m a tile) and 1.2 m courses of
// granite (8 courses a tile).
const materials: Record<string, Material> = {};
type Stone = "lime" | "granite" | "coffer" | "casing";
const STONE: Record<Stone, { map: string; normal?: string; tile: [number, number]; base: Material }> = {
  lime: { map: "lime", normal: "lime_n", tile: [4.5, 4.0], base: { roughness: 0.82, metalness: 0, normal_scale: 0.9 } },
  granite: { map: "granite", normal: "granite_n", tile: [6.4, 9.4], base: { roughness: 0.42, metalness: 0, normal_scale: 0.6, specular: 0.6 } },
  coffer: { map: "granite", normal: "granite_n", tile: [3.2, 3.2], base: { roughness: 0.5, metalness: 0, color: "#7a5a50", normal_scale: 0.4 } },
  // Starlight: a faint cold glow so the white casing reads against the stars.
  casing: { map: "casing", tile: [6, 6], base: { roughness: 0.9, metalness: 0, emissive: "#7d8fb8", emissive_intensity: 0.025 } },
};
function stone(kind: Stone, u: number, v: number): string {
  const s = STONE[kind];
  // Repeats are rounded (whole tiles past 2, quarters below) so the scene
  // needs few materials: each map is a texture slot, and there are 64.
  const q = (x: number) => (x >= 2 ? Math.round(x) : Math.max(0.25, Math.round(x * 4) / 4));
  const r: [number, number] = [q(u / s.tile[0]), q(v / s.tile[1])];
  const id = `${kind}_${r[0]}x${r[1]}`.replaceAll(".", "_");
  materials[id] ??= {
    ...s.base,
    map: { texture: s.map, repeat: r },
    ...(s.normal ? { normal_map: { texture: s.normal, repeat: r } } : {}),
  };
  return id;
}

// ---------------------------------------------------------------- building
const nodes: Record<string, Node> = {};
let blocks = 0;
/** A box `size` [x, y, z] centred at `at` in `parent`'s frame, tiled on its big faces. */
function box(parent: string | null, at: Vec3, size: Vec3, kind: Stone, face: "side" | "flat" | "end" = "side", rotation?: Vec3) {
  // Box faces map the whole image once: +-x faces span z by y, +-y faces x by z, +-z faces x by y.
  const [u, v] = face === "side" ? [size[2], size[1]] : face === "flat" ? [size[0], size[2]] : [size[0], size[1]];
  nodes[`b${blocks++}`] = {
    ...(parent ? { parent } : {}),
    transform: { position: round(at), ...(rotation ? { rotation } : {}) },
    mesh: { geometry: { box: { size: round(size) } }, material: stone(kind, u, v) },
  };
}
/** A frame node: a passage's start point and slope. Children use its local axes (forward is -z). */
function frame(id: string, at: Vec3, tilt: number) {
  nodes[id] = { transform: { position: round(at), rotation: [tilt, 0, 0] } };
}
/** A straight passage in `id`'s frame: floor, roof and two walls from `from` to `to` metres. */
function passage(id: string, w: number, h: number, kind: Stone, parts: { floor?: [number, number]; roof?: [number, number][]; walls?: [number, number]; inset?: number }) {
  const [f0, f1] = parts.floor ?? [0, 0];
  if (f1 > f0) box(id, [0, -T / 2, -(f0 + f1) / 2], [w + 2 * T, T, f1 - f0], kind, "flat");
  for (const [r0, r1] of parts.roof ?? []) box(id, [0, h + T / 2, -(r0 + r1) / 2], [w + 2 * T, T, r1 - r0], kind, "flat");
  const [w0, w1] = parts.walls ?? [0, 0];
  const x = w / 2 + (parts.inset ?? 0) + T / 2;
  for (const side of [-1, 1]) box(id, [side * x, h / 2, -(w0 + w1) / 2], [T, h, w1 - w0], kind);
}

// The Descending Passage, from the casing down past the junction into the dark.
frame("desc", E0, DESC);
passage("desc", W, PH, "lime", { floor: [0, 40], roof: [[ROOF_OUT / 2, JUNCTION - MOUTH], [JUNCTION, 40]], walls: [ROOF_OUT / 2, 40] });

// The Ascending Passage, open (no plugs yet), up to the gallery.
frame("asc", F, ASC);
passage("asc", W, PH, "lime", { floor: [0, ASC_LEN], roof: [[-ASC_TAIL, ASC_LEN + ASC_HEAD]], walls: [-ASC_TAIL, ASC_LEN + ASC_HEAD], inset: 0.01 });

// The Horizontal Passage to the Queen's Chamber, level from the gallery's foot.
frame("qp", A, 0);
const QP_ROOF = GUTTER_FROM * Math.cos(GAL * D);
passage("qp", W, QP_H, "lime", { floor: [0, 14], roof: [[QP_ROOF, 14]], walls: [0, 14] });

// The Grand Gallery.
frame("gal", A, GAL);
const galLen = GAL_LEN + 8; // walls and roof run 4 m past both ends, into the end walls
const galMid = -GAL_LEN / 2;
box("gal", [0, -T / 2, -(GUTTER_FROM + GAL_LEN) / 2], [W + 0.02, T, GAL_LEN - GUTTER_FROM], "lime", "flat");
for (const side of [-1, 1]) {
  // Ramps (reaching down to wall in the Horizontal Passage where the gutter is open) with their slots.
  box("gal", [side * (W / 2 + 0.008 + RAMP_W / 2), (RAMP_H * cosG - 2) / 2, galMid], [RAMP_W, RAMP_H * cosG + 2, GAL_LEN], "lime");
  nodes[`slots_${side}`] = {
    parent: "gal",
    mesh: {
      geometry: { box: { size: [0.2, 0.02, 0.5] } },
      material: "slot",
      instances: { array: { count: 28, start: [side * (W / 2 + RAMP_W / 2), RAMP_H * cosG - 0.005, -0.9], step: [0, 0, -GAL_LEN / 28.4] } },
    },
  };
  // Vertical lower wall, then seven corbels stepping in.
  box("gal", [side * (GAL_W / 2 + T / 2), (WALL_H * cosG) / 2, galMid], [T, WALL_H * cosG, galLen], "lime");
  for (let k = 1; k <= 7; k++) {
    const inner = GAL_W / 2 - k * STEP_IN;
    const y0 = (WALL_H + (k - 1) * COURSE) * cosG;
    box("gal", [side * (inner + T / 2), y0 + (COURSE * cosG) / 2, galMid], [T, COURSE * cosG, galLen], "lime");
  }
}
// The roof: slabs set a little steeper than the floor, each in its own notch (the ratchet).
nodes.gal_roof = {
  parent: "gal",
  mesh: {
    geometry: { box: { size: [W + 2 * T, T, 1.2] } },
    material: stone("lime", W + 2 * T, 1.2),
    instances: { list: Array.from({ length: 46 }, (_, i) => ({ position: [0, GAL_H * cosG + T / 2 - 0.02, 3.6 - i * 1.18] as Vec3, rotation: [1.6, 0, 0] as Vec3 })) },
  },
};
// North end wall above and beside the Ascending Passage's mouth.
const ascTopY = A[1] + PH / Math.cos(ASC * D);
const wallTo = A[1] + GAL_H + 1;
box(null, [X, (ascTopY + wallTo) / 2, A[2] + T / 2], [GAL_W + 2 * T, wallTo - ascTopY, T], "lime", "end");
for (const side of [-1, 1]) box(null, [X + side * (W / 2 + (GAL_W - W) / 4 + T / 2), (A[1] - 1 + ascTopY) / 2, A[2] + T / 2], [(GAL_W - W) / 2 + T, ascTopY - A[1] + 1, T], "lime", "end");
// The Great Step and the platform behind it.
box(null, [X, FLOOR - 1.2, (TOP[2] + Z_SOUTH) / 2], [GAL_W, 2.4, STEP_D], "lime", "flat");
// South end wall, with the first low passage through it.
const southTo = A[1] + GAL_H + (A[2] - Z_SOUTH) * Math.tan(GAL * D) + 1;
box(null, [X, (FLOOR + LOW_H + southTo) / 2, Z_SOUTH - T / 2], [GAL_W + 2 * T, southTo - FLOOR - LOW_H, T], "lime", "end");
for (const side of [-1, 1]) box(null, [X + side * (W / 2 + (GAL_W - W) / 4 + T / 2), FLOOR + LOW_H / 2, Z_SOUTH - T / 2], [(GAL_W - W) / 2 + T, LOW_H, T], "lime", "end");

// First low passage (limestone) and the Antechamber.
frame("low1", [X, FLOOR, Z_SOUTH], 0);
passage("low1", W, LOW_H, "lime", { floor: [0, 1.32], roof: [[0, 1.32]], walls: [0, 1.32] });
frame("ante", [X, FLOOR, AC_N], 0);
box("ante", [0, -T / 2, -AC_LEN / 2], [AC_W + 2 * T, T, AC_LEN], "granite", "flat");
box("ante", [0, AC_H + T / 2, -AC_LEN / 2], [AC_W + 2 * T, T, AC_LEN], "lime", "flat");
const WAINSCOT = 2.6;
const SLOTS: [number, number][] = [[0.12, 0.55], [1.0, 1.53], [1.66, 2.19], [2.32, 2.85]];
for (const side of [-1, 1]) {
  // Slot backs, then granite pilasters between the slots, limestone above.
  box("ante", [side * (AC_W / 2 + 0.1 + T / 2), WAINSCOT / 2, -AC_LEN / 2], [T, WAINSCOT, AC_LEN], "granite");
  let z = 0;
  for (const [a, b] of [...SLOTS, [AC_LEN, AC_LEN] as [number, number]]) {
    if (a > z) box("ante", [side * (AC_W / 2 + 0.05), WAINSCOT / 2, -(z + a) / 2], [0.1, WAINSCOT, a - z], "granite");
    z = b;
  }
  box("ante", [side * (AC_W / 2 + T / 2), (WAINSCOT + AC_H) / 2, -AC_LEN / 2], [T, AC_H - WAINSCOT, AC_LEN], "lime");
}
// End walls with the low passages through them.
for (const z of [0, -AC_LEN]) {
  const out = z === 0 ? T / 2 : -T / 2;
  box("ante", [0, (LOW_H + AC_H) / 2, z + out], [AC_W + 0.2, AC_H - LOW_H, T], "granite", "end");
  for (const side of [-1, 1]) box("ante", [side * (W / 2 + (AC_W + 0.2 - W) / 4), LOW_H / 2, z + out], [(AC_W + 0.2 - W) / 2, LOW_H, T], "granite", "end");
}
// The granite leaf (fixed, you duck under it) and the three portcullis slabs, raised.
box("ante", [0, (LOW_H + 2.4) / 2, -(SLOTS[0][0] + SLOTS[0][1]) / 2], [AC_W + 0.2, 2.4 - LOW_H, 0.4], "granite", "end");
for (const [a, b] of SLOTS.slice(1)) {
  box("ante", [0, 2.95, -(a + b) / 2], [AC_W + 0.18, 1.2, b - a - 0.04], "granite", "end");
  nodes[`log${blocks++}`] = { parent: "ante", transform: { position: [0, 3.66, -(a + b) / 2], rotation: [0, 0, 90] }, mesh: { geometry: { cylinder: { radius: 0.1, height: AC_W + 0.2, segments: 12 } }, material: "timber" } };
}

// Second low passage (granite) and the King's Chamber.
frame("low2", [X, FLOOR, AC_S], 0);
passage("low2", W, LOW_H, "granite", { floor: [0, 2.53], roof: [[0, 2.53]], walls: [0, 2.53] });
const kcX = (KC_E + KC_W) / 2;
const kcZ = KC_N - KC_WID / 2;
box(null, [kcX, FLOOR - T / 2, kcZ], [KC_LEN + 2 * T, T, KC_WID + 2 * T], "granite", "flat");
box(null, [kcX, FLOOR + KC_H + T / 2, kcZ], [KC_LEN + 2 * T, T, KC_WID + 2 * T], "granite", "flat");
box(null, [KC_E + T / 2, FLOOR + KC_H / 2, kcZ], [T, KC_H, KC_WID], "granite");
box(null, [KC_W - T / 2, FLOOR + KC_H / 2, kcZ], [T, KC_H, KC_WID], "granite");
box(null, [kcX, FLOOR + KC_H / 2, KC_N - KC_WID - T / 2], [KC_LEN, KC_H, T], "granite", "end");
// North wall: around the doorway at its east end.
box(null, [(KC_W + X - W / 2) / 2, FLOOR + KC_H / 2, KC_N + T / 2], [X - W / 2 - KC_W, KC_H, T], "granite", "end");
box(null, [(X + W / 2 + KC_E) / 2, FLOOR + KC_H / 2, KC_N + T / 2], [KC_E - X - W / 2, KC_H, T], "granite", "end");
box(null, [X, FLOOR + (LOW_H + KC_H) / 2, KC_N + T / 2], [W, KC_H - LOW_H, T], "granite", "end");
// The two "air shafts", 0.91 m up and 2.5 m from the east wall, and the joints of the nine roof beams.
for (const z of [KC_N - 0.01, KC_N - KC_WID + 0.01]) nodes[`shaft${blocks++}`] = { transform: { position: round([KC_E - 2.5, FLOOR + 0.98, z]) }, mesh: { geometry: { box: { size: [0.2, 0.14, 0.02] } }, material: "slot" } };
nodes.beams = { mesh: { geometry: { box: { size: [0.012, 0.01, KC_WID] } }, material: "slot", instances: { array: { count: 8, start: round([KC_W + KC_LEN / 9, FLOOR + KC_H - 0.004, kcZ]), step: [KC_LEN / 9, 0, 0] } } } };
// The coffer: one hollowed block, its long side north-south. Lid beside it on timber blocks.
const [cx, cy, cz] = COFFER;
box(null, [cx, cy + 0.09, cz], [0.98, 0.18, 2.28], "coffer", "flat");
for (const side of [-1, 1]) {
  box(null, [cx + side * 0.415, cy + 0.18 + 0.435, cz], [0.15, 0.87, 2.28], "coffer");
  box(null, [cx, cy + 0.18 + 0.435, cz + side * 1.065], [0.68, 0.87, 0.15], "coffer", "end");
  nodes[`prop${blocks++}`] = { transform: { position: round([cx + 1.4, cy + 0.06, cz + side * 0.75]) }, mesh: { geometry: { box: { size: [1.0, 0.12, 0.16] } }, material: "timber" } };
}
box(null, [cx + 1.4, cy + 0.12 + 0.1, cz], [0.98, 0.2, 2.28], "coffer", "flat");

// ---------------------------------------------------------------- outside
// The north face: one triangle of casing with the doorway cut out.
const SLANT = Math.hypot(HALF_BASE, HEIGHT);
nodes.north_face = { transform: { position: FACE_ORIGIN, rotation: [+(FACE - 90).toFixed(3), 0, 0] } };
nodes.casing = {
  parent: "north_face",
  mesh: {
    geometry: {
      shape: {
        polygon: [[-HALF_BASE, 0], [HALF_BASE, 0], [0, +SLANT.toFixed(2)]],
        contours: [[[X - W / 2, DOOR_V], [X - W / 2, DOOR_TOP_V], [X + W / 2, DOOR_TOP_V], [X + W / 2, DOOR_V]].map(([u, v]) => [+u.toFixed(3), +v.toFixed(3)] as [number, number])],
      },
    },
    material: stone("casing", 2 * HALF_BASE, SLANT),
  },
};
// The double chevron gable over the doorway (shown on the face; see the header).
for (const [i, rise, span] of [[0, 1.0, 1.6], [1, 2.1, 2.5]] as const) {
  for (const side of [-1, 1]) {
    const len = Math.hypot(span, rise + 0.8);
    const ang = Math.atan2(rise + 0.8, span) / D;
    nodes[`chevron${i}${side}`] = {
      parent: "north_face",
      transform: { position: round([X + (side * span) / 2, DOOR_TOP_V + 0.2 + rise / 2 + 0.4, 0.06]), rotation: [0, 0, +(-side * ang).toFixed(2)] },
      mesh: { geometry: { box: { size: [+len.toFixed(3), 0.7, 0.3] } }, material: stone("lime", len, 0.7) },
    };
  }
}
nodes.sand = { transform: { position: [0, -0.02, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [2400, 2400] } }, material: "sand", cast_shadows: false } };
nodes.sky = { transform: { position: [0, 730, -1100] }, mesh: { geometry: { plane: { size: [3600, 2025] } }, material: "sky", cast_shadows: false } };

// ---------------------------------------------------------------- the walk
// Waypoints [time, eye, look-at]; each shot is a smooth curve through its
// points. Between shots the frame dips to black and the walk skips ahead.
type Way = [number, Vec3, Vec3];
const CROUCH = 0.85;
const STAND = 1.6;
const shots: Way[][] = [
  // 1. The pyramid against the stars from 160 m out.
  [
    [0, [X + 4, 1.7, 285], [0, 62, 0]],
    [3.6, [X + 3, 1.7, 272], [0, 58, 0]],
  ],
  // 2. Up the casing to the doorway, look up at the gable, crouch and go in and down.
  [
    [3.6, onFace(X, 2, 1.7), onFace(X, 26, 0.5)],
    [6.8, onFace(X, 11, 1.5), onFace(X, 24, 0.6)],
    [8.8, onFace(X, DOOR_V - 1.2, 1.35), onFace(X, DOOR_V + 2.4, 0.2)],
    [10.0, onFace(X, DOOR_V + 0.2, 1.15), onFace(X, DOOR_V + 3.4, 0)],
    [11.2, descAt(0.4, CROUCH), descAt(5, 0.55)],
    [15.6, descAt(4.8, CROUCH), descAt(10, 0.5)],
  ],
  // 3. To the junction, look up into the mouth, climb into the Ascending Passage.
  [
    [15.6, descAt(23.2, CROUCH), descAt(29, 0.55)],
    [18.6, descAt(26.3, CROUCH), descAt(32, 0.6)],
    [19.8, descAt(26.7, 0.8), ascAt(3, 0.7)],
    [20.9, descAt(27.4, 1.15), ascAt(4, 0.7)],
    [22.0, ascAt(0.9, CROUCH), ascAt(6, 0.6)],
    [23.6, ascAt(2.8, CROUCH), ascAt(8, 0.6)],
  ],
  // 4. Out of the Ascending Passage at the foot of the gallery; the Horizontal Passage runs on ahead, below.
  [
    [23.6, ascAt(35.2, CROUCH), ascAt(41, 0.6)],
    [26.0, ascAt(38.9, 0.95), galAt(6, 1.2)],
    [26.9, galAt(0.45, 1.5, 0.1), add(A, [0, 0.4, -6])],
    [27.9, galAt(1.3, RAMP_H + STAND - 0.05, 0.62), add(A, [0, 0.6, -6])],
    [28.6, galAt(2.4, RAMP_H + STAND - 0.05, 0.62), galAt(10, 2.4)],
  ],
  // 5. Up the Grand Gallery: the hero look up at the corbels and the ratchet roof.
  [
    [28.6, galAt(2.4, RAMP_H + STAND - 0.05, 0.62), galAt(10, 2.4)],
    [30.4, galAt(4.6, STAND + 0.1, 0.2), galAt(12.5, 2.6)],
    [32.6, galAt(6.8, STAND, 0), galAt(15, 5.0)],
    [35.2, galAt(9.2, STAND, 0), galAt(19, 6.6)],
    [37.2, galAt(11.2, STAND, 0), galAt(21, 4.4)],
    [39.4, galAt(13.4, STAND, 0), galAt(22, 2.4)],
  ],
  // 6. The top of the gallery, the Great Step, the low passage and the Antechamber.
  [
    [39.4, galAt(40.6, STAND, 0), galAt(50, 1.8)],
    [42.4, galAt(45.7, STAND, 0), [X, FLOOR + 1.0, Z_SOUTH - 1]],
    [43.2, [X, FLOOR + STAND, TOP[2] - 0.5], [X, FLOOR + 0.6, AC_N]],
    [43.9, [X, FLOOR + CROUCH, Z_SOUTH + 0.05], [X, FLOOR + 0.6, AC_N - 1]],
    [44.7, [X, FLOOR + CROUCH, AC_N - 0.33], [X, FLOOR + 1.2, AC_N - 2]],
    [45.4, [X, FLOOR + 1.5, AC_N - 1.05], [X, FLOOR + 2.6, AC_N - 2.6]],
    [46.4, [X, FLOOR + 1.55, AC_N - 1.15], [X + 0.2, FLOOR + 2.8, AC_N - 3.0]],
  ],
  // 7. The King's Chamber: in at the north-east corner, turn west, walk to the coffer.
  [
    [46.4, [X, FLOOR + CROUCH, KC_N + 1.0], [X - 0.6, FLOOR + 0.9, KC_N - 3]],
    [47.6, [X, FLOOR + 1.0, KC_N - 0.4], [X - 2, FLOOR + 1.3, KC_N - 3]],
    [48.6, [X - 0.3, FLOOR + STAND, KC_N - 1.5], [cx, FLOOR + 1.3, cz]],
    [54.0, [cx + 2.7, FLOOR + STAND, cz + 0.4], [cx, FLOOR + 0.8, cz]],
    [56.6, [cx + 2.1, FLOOR + 1.6, cz + 0.25], [cx, FLOOR + 0.6, cz - 0.05]],
    [58, [cx + 2.0, FLOOR + 1.58, cz + 0.22], [cx, FLOOR + 0.58, cz - 0.08]],
  ],
];

/** Cubic Hermite through the waypoints (Catmull-Rom tangents from the times). */
function curve(way: Way[], t: number, which: 1 | 2): Vec3 {
  let i = 0;
  while (i < way.length - 2 && t > way[i + 1][0]) i++;
  const [t0, t1] = [way[i][0], way[i + 1][0]];
  const p = (j: number) => way[Math.max(0, Math.min(way.length - 1, j))][which];
  const tt = (j: number) => way[Math.max(0, Math.min(way.length - 1, j))][0];
  const tan = (j: number) => mul(sub(p(j + 1), p(j - 1)), 1 / Math.max(1e-6, tt(j + 1) - tt(j - 1)));
  const h = t1 - t0;
  const u = Math.max(0, Math.min(1, (t - t0) / h));
  const [h00, h10, h01, h11] = [2 * u ** 3 - 3 * u ** 2 + 1, u ** 3 - 2 * u ** 2 + u, -2 * u ** 3 + 3 * u ** 2, u ** 3 - u ** 2];
  return add(add(mul(p(i), h00), mul(tan(i), h10 * h)), add(mul(p(i + 1), h01), mul(tan(i + 1), h11 * h)));
}

/** Yaw and pitch (degrees, X then Y) that turn -z towards `dir`. */
const aim = (dir: Vec3): Vec3 => {
  const f = norm(dir);
  return [+(Math.asin(f[1]) / D).toFixed(2), +(Math.atan2(-f[0], -f[2]) / D).toFixed(2), 0];
};
const rotate = ([pitch, yaw]: Vec3, v: Vec3): Vec3 => {
  const [cp, sp, cy, sy] = [Math.cos(pitch * D), Math.sin(pitch * D), Math.cos(yaw * D), Math.sin(yaw * D)];
  const y = v[1] * cp - v[2] * sp;
  const z = v[1] * sp + v[2] * cp;
  return [v[0] * cy + z * sy, y, -v[0] * sy + z * cy];
};

const RATE = 12; // keys per second
const TORCH: Vec3 = [0.34, -0.19, -0.62]; // where the flame sits, from the eye
const eyeKeys: ReturnType<typeof key<Vec3>>[] = [];
const lookKeys: ReturnType<typeof key<Vec3>>[] = [];
const rigKeys: ReturnType<typeof key<Vec3>>[] = [];
const rotKeys: ReturnType<typeof key<Vec3>>[] = [];
const reachKeys: ReturnType<typeof key<Vec3>>[] = [];
const PARKED: Vec3 = [0, -400, 0];
const REACH: [number, number] = [26.0, 46.4]; // the gallery: a second, wider light from the torch
let bobPhase = 0;
let last = -1;
for (const way of shots) {
  const [ta, tb] = [way[0][0], way[way.length - 1][0]];
  const times: number[] = [];
  for (let t = Math.ceil(ta * RATE) / RATE; t < tb - 1e-6; t += 1 / RATE) times.push(+t.toFixed(4));
  if (times[0] !== ta) times.unshift(ta);
  times.push(tb - (tb === DURATION ? 0 : 0.002));
  for (const t of times) {
    if (t <= last) continue;
    last = t;
    let eye = curve(way, t, 1);
    let look = curve(way, t, 2);
    // Head bob from walking speed: a step every 0.58 s, smaller when crouched.
    const v = Math.hypot(...sub(curve(way, Math.min(tb, t + 0.05), 1), curve(way, Math.max(ta, t - 0.05), 1))) / 0.1;
    const walking = Math.min(1, v / 0.9);
    bobPhase = t * 1.72 * 2 * Math.PI;
    const amp = 0.02 * walking;
    const fwd = norm(sub(look, eye));
    const right = norm([-fwd[2], 0, fwd[0]]);
    const bob = add([0, amp * Math.sin(bobPhase), 0], mul(right, 0.6 * amp * Math.sin(bobPhase / 2)));
    eye = add(eye, bob);
    look = add(look, bob);
    const rot = aim(sub(look, eye));
    eyeKeys.push(key(t, round(eye), "linear"));
    lookKeys.push(key(t, round(look), "linear"));
    rigKeys.push(key(t, round(eye), "linear"));
    // The hand follows the gaze, but less far up or down, so the torch stays upright.
    const hold: Vec3 = [Math.max(-28, Math.min(28, rot[0])), rot[1], 0];
    rotKeys.push(key(t, hold, "linear"));
    const torch = add(eye, rotate(hold, TORCH));
    reachKeys.push(key(t, t >= REACH[0] && t < REACH[1] ? round(add(torch, [0, 0.9, 0])) : PARKED, "linear"));
  }
}

// ---------------------------------------------------------------- the torch
// `hand` rides with the eye; the torch, its flame, its lights and a black
// card for the dips are its children.
nodes.hand = { transform: { position: eyeKeys[0].value } };
nodes.torch = { parent: "hand", transform: { position: TORCH, rotation: [-12, 0, -16] } };
nodes.stick = { parent: "torch", transform: { position: [0, -0.26, 0] }, mesh: { geometry: { cylinder: { radius: 0.014, height: 0.42, segments: 10 } }, material: "stick" } };
nodes.wrap = { parent: "torch", transform: { position: [0, -0.04, 0] }, mesh: { geometry: { cylinder: { radius: 0.024, height: 0.1, segments: 12 } }, material: "wrap" } };
nodes.flame = { parent: "torch", transform: { position: [0, 0.075, 0] }, mesh: { geometry: { plane: { size: [0.24, 0.24] } }, material: "flame", billboard: "spherical", cast_shadows: false } };
nodes.flicker = { parent: "torch", transform: { position: [0, 0.09, 0] } };
nodes.embers = { parent: "torch", transform: { position: [0, 0.11, 0] }, particles: { preset: "embers", count: 18, size: 0.004, lifetime: 0.9, speed: 0.25, emitter: { sphere: { radius: 0.025 } }, direction: [0, 1, 0], spread: 25, gravity: [0, 0.3, 0], seed: 4 } };
nodes.dust = { parent: "hand", transform: { position: [0, 0, -1.6] }, particles: { count: 90, size: 0.003, lifetime: 7, speed: 0.02, emitter: { box: { size: [2.2, 1.5, 2.6] } }, colors: ["#2a2016", "#4a3a28", "#2a2016"], seed: 9 } };
nodes.reach = { transform: { position: PARKED } };
nodes.dip = { parent: "hand", transform: { position: [0, 0, -0.07] }, mesh: { geometry: { plane: { size: [0.4, 0.25] } }, material: "black", cast_shadows: false } };

// Black at the start, between shots and at the end.
const DIPS = shots.slice(1).map((s) => s[0][0]).filter((t) => t !== 28.6); // the gallery shot runs straight on
const dipKeys = [key(0, 1), key(0.8, 0)];
for (const t of DIPS) dipKeys.push(key(t - 0.45, 0), key(t - 0.05, 1), key(t + 0.05, 1), key(t + 0.5, 0));
dipKeys.push(key(DURATION - 1.2, 0), key(DURATION - 0.05, 1));

const scene = defineScene({
  seed: 26,
  meta: {
    title: "Pyramid torch walk",
    description:
      "A torch-lit walk into the newly finished Great Pyramid of Giza, about 2560 BCE: up the white casing at night, down the Descending Passage, up the open Ascending Passage and the Grand Gallery to the coffer in the King's Chamber, on the real route at the real sizes.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { solid: "#000000" }, reflections: "none" },
  textures: {
    lime: { src: `${ASSETS}/limestone.jpg`, size: 2048 },
    lime_n: { src: `${ASSETS}/limestone_normal.jpg` },
    granite: { src: `${ASSETS}/granite.jpg` },
    granite_n: { src: `${ASSETS}/granite_normal.jpg` },
    casing: { src: `${ASSETS}/casing.jpg` },
    sky: { src: `${ASSETS}/sky.jpg` },
    flame: { src: `${ASSETS}/flame.jpg` },
  },
  materials: {
    ...materials,
    sand: { color: "#4a4030", roughness: 1, metalness: 0, emissive: "#3a4258", emissive_intensity: 0.02 },
    // Self-lit (emissive) images: the night sky, and the flame as a 2 x 2 flipbook added on top.
    sky: { color: "#000000", roughness: 1, metalness: 0, emissive: "#dfe4ff", emissive_intensity: 0.85, emissive_map: { texture: "sky" } },
    flame: { color: "#000000", roughness: 1, metalness: 0, emissive: "#ffffff", emissive_intensity: 3.2, emissive_map: flipbook("flame", 2, 2, { fps: 9 }), blend: "add", double_sided: true },
    stick: { color: "#4a3220", roughness: 0.85, metalness: 0 },
    wrap: { color: "#2a1d14", roughness: 1, metalness: 0, emissive: "#ff7a2a", emissive_intensity: 0.6 },
    timber: { color: "#6b4a2c", roughness: 0.9, metalness: 0 },
    slot: { color: "#050403", roughness: 1, metalness: 0 },
    black: { color: "#000000", unlit: true },
  },
  nodes,
  lighting: {
    rig: null,
    lights: {
      // The flame: a warm point light that flickers (its node jitters).
      flame: { point: { parent: "flicker", position: [0, 0, 0], color: "#ff9447", intensity: 0.85, range: 5.5 } },
      // In the gallery and the chambers the torch is held high, so its light reaches the corbels.
      reach: { point: { parent: "reach", position: [0, 0, 0], color: "#ff9a4a", intensity: 0.9, range: 11 } },
    },
  },
  camera: { position: eyeKeys[0].value, target: lookKeys[0].value, fov: 58, near: 0.03, far: 3000 },
  // No bloom: in this renderer it spreads a hot pixel at the flame into a white dot.
  post: { bloom: 0, vignette: 0.45, grain: 0.05, msaa: 4 },
  timeline: {
    duration: DURATION,
    loop: "once",
    tracks: {
      eye: track("$camera", "position", eyeKeys),
      look: track("$camera", "look_at", lookKeys),
      fov: track("$camera", "fov", [key(0, 44), key(3.55, 44, "linear"), key(3.65, 58), key(DURATION, 58)]),
      hand: track("hand", "position", rigKeys),
      turn: track("hand", "rotation", rotKeys),
      reach: track("reach", "position", reachKeys),
      flicker: track("flicker", "position", [key(0, [0, 0, 0] as Vec3)], { wiggle: wiggle([0.035, 0.05, 0.035], { frequency: 7, seed: 3 }) }),
      flame_size: track("flame", "scale", [key(0, [1, 1, 1] as Vec3)], { wiggle: wiggle([0.12, 0.18, 0.12], { frequency: 5, seed: 7 }) }),
      dip: track("dip", "opacity", dipKeys),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 32, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

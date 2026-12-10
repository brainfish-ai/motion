/**
 * HAND-AUTHORED model and voice (written by a person with an AI assistant in
 * an editor). CC0: no scanned, traced, sampled or third-party source.
 *
 * Juno sings a short vocalise. This script writes the three files of the
 * `examples/face-singer.json` scene:
 *
 * - `examples/face/juno.glb`: a cartoon head and shoulders. The head skin is
 *   one surface grown outwards from the lips, so the mouth opens cleanly,
 *   and carries ARKit-named mouth targets (`jawOpen`, `mouthClose`,
 *   `mouthFunnel`, `mouthPucker`, `mouthSmileLeft`, ...). Lower teeth and
 *   tongue are separate parts for a `jaw` node; eyes, irises and lids are
 *   parts centred on the eye so they turn in place.
 * - `examples/face/juno-song.wav`: the voice, made by formant synthesis (a
 *   glottal pulse through vowel resonances, with vibrato), 22.05 kHz mono.
 * - the scene on stdout, with an empty `song` lipsync track.
 *
 * Fill the mouth cues from the sound with the CLI:
 *
 *   node examples/ts/face-singer.ts > examples/face-singer.json
 *   motion-sdk lipsync examples/face/juno-song.wav --engine builtin \
 *     --scene examples/face-singer.json --track song -o examples/face-singer.json
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineScene, key, track } from "@motion-sdk/scene";
import { deform, ellipsoid, lathe, loft, poly, toGlb, toMesh, type GlbPart, type Mesh, type Poly, type V3 } from "@motion-sdk/scene/model";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "face");

// ------------------------------------------------------------------ math

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => mul(a, 1 / Math.hypot(...a));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const bump = (d: V3, at: V3, width: number) => Math.exp(-((Math.acos(Math.min(1, dot(d, unit(at)))) / width) ** 2));
const rad = (deg: number) => (deg * Math.PI) / 180;

// ------------------------------------------------------------------ head

// Head space: origin at the top of the neck, +Y up, +Z forward.
const C: V3 = [0, 0.33, 0.02];
const R: V3 = [0.3, 0.34, 0.31];
const tilt = rad(20);
const X: V3 = [1, 0, 0];
const A: V3 = [0, -Math.sin(tilt), Math.cos(tilt)]; // out of the mouth
const U: V3 = [0, Math.cos(tilt), Math.sin(tilt)]; // up across the lips
const radius = (d: V3) => 1 / Math.hypot(d[0] / R[0], d[1] / R[1], d[2] / R[2]);
const eyeDir = (side: number): V3 => {
  const yaw = 0.36 * side;
  const pitch = 0.2;
  return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
};

/** Bumps and dents on the base egg, by direction from the head centre. */
function relief(d: V3): number {
  let r = 0;
  r += 0.045 * bump(d, [0, 0.12, 1], 0.11); // nose
  r += 0.016 * bump(d, [0.55, -0.05, 0.85], 0.3) + 0.016 * bump(d, [-0.55, -0.05, 0.85], 0.3); // cheeks
  r += 0.05 * bump(d, [1, 0.05, -0.05], 0.16) + 0.05 * bump(d, [-1, 0.05, -0.05], 0.16); // ears
  r -= 0.012 * bump(d, eyeDir(1), 0.17) + 0.012 * bump(d, eyeDir(-1), 0.17); // eye sockets
  r += 0.015 * bump(d, [0, -0.75, 0.66], 0.25); // chin
  return r;
}

/** A point `extra` above the skin along direction `d`, with the taller crown. */
function skin(d: V3, extra = 0): V3 {
  const p = add(C, mul(d, radius(d) + relief(d) + extra));
  if (p[1] > C[1]) p[1] = C[1] + (p[1] - C[1]) * 1.08;
  return p;
}

const M: V3 = skin(A);
/** Mouth-frame coordinates: across, up, out. */
const frame = (p: V3): V3 => {
  const q = sub(p, M);
  return [dot(q, X), dot(q, U), dot(q, A)];
};
const unframe = ([u, v, w]: V3): V3 => add(M, add(mul(X, u), add(mul(U, v), mul(A, w))));

// The head skin: rings around the mouth axis from the lip line to a pole at
// the back of the head. The first rings are squashed into a slit; rings
// inside it roll into the mouth.
const psi0 = 0.36;
const SEG = 48;
const OUTER = 30;
const head: Poly = poly();
const rings: number[][] = [];
const lipRing: V3[] = [];
for (let k = 0; k < OUTER; k++) {
  const psi = psi0 + (Math.PI - psi0 - 1e-3) * (k / OUTER) ** 1.6;
  const squash = 0.04 + 0.96 * smooth(psi0, psi0 + 0.7, psi);
  const ring: V3[] = [];
  for (let j = 0; j < SEG; j++) {
    const a = (j / SEG) * Math.PI * 2;
    const l: V3 = [Math.sin(psi) * Math.cos(a), Math.sin(psi) * Math.sin(a) * squash, Math.cos(psi)];
    const d = unit(add(mul(X, l[0]), add(mul(U, l[1]), mul(A, l[2]))));
    const lip = 0.016 * Math.exp(-(((psi - psi0 - 0.05) / 0.06) ** 2)) * (1 - 0.5 * Math.abs(Math.cos(a)));
    ring.push(skin(d, lip));
  }
  if (k === 0) lipRing.push(...ring);
  rings.push(ring.map((p) => head.verts.push(p) - 1));
}
const inner: number[][] = [];
for (let i = 1; i <= 4; i++) {
  const ring = lipRing.map((p) => {
    const [u, v, w] = frame(p);
    return i < 4 ? unframe([u * (1 - 0.04 * i), v * (1 - 0.25 * i), w - 0.02 * i]) : unframe([u * 0.8, v * 0.2, w - 0.09]);
  });
  inner.push(ring.map((p) => head.verts.push(p) - 1));
}
const pole = head.verts.push(skin(mul(A, -1))) - 1;
const all = [...inner.reverse(), ...rings];
for (let r = 0; r + 1 < all.length; r++)
  for (let j = 0; j < SEG; j++) {
    const a = all[r];
    const b = all[r + 1];
    head.faces.push([a[j], b[j], b[(j + 1) % SEG], a[(j + 1) % SEG]]);
  }
const last = rings[OUTER - 1];
for (let j = 0; j < SEG; j++) head.faces.push([last[j], pole, last[(j + 1) % SEG]]);
{
  // Wind outwards: the face beside the nose must point forwards.
  const f = head.faces[(all.length - OUTER + 4) * SEG];
  const [p0, p1, p2] = f.map((i) => head.verts[i]);
  if (dot(cross(sub(p1, p0), sub(p2, p0)), sub(p0, C)) < 0) head.faces = head.faces.map((g) => [...g].reverse());
}

// ------------------------------------------------------------------ mouth shapes

// The jaw turns about X through a point behind and above the mouth. The
// scene's `jaw` node sits there and turns by the same angle.
const JAW_ANGLE = 22;
const J: V3 = unframe([0, 0.1, -0.22]);
const turn = (p: V3, pivot: V3, deg: number): V3 => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  const q = sub(p, pivot);
  return add(pivot, [q[0], q[1] * c - q[2] * s, q[1] * s + q[2] * c]);
};
const lerp3 = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t));

/** 1 below the lip line (the lower lip and jaw), 0 above; a wider blend away from the mouth. */
const lower = ([u, v]: V3) => {
  const w = 0.004 + 0.4 * Math.max(0, Math.abs(u) - 0.1);
  return smooth(w, -w, v);
};
const jawPart = (p: V3) => {
  const f = frame(p);
  return lower(f) * smooth(-0.3, -0.12, f[2]);
};
const lips = ([u, v]: V3, wu = 0.17, wv = 0.05) => Math.exp(-((u / wu) ** 2 + (v / wv) ** 2));
const corner = ([u, v]: V3) => Math.exp(-(((Math.abs(u) - 0.11) / 0.07) ** 2 + (v / 0.07) ** 2));
const left = ([u]: V3) => smooth(-0.05, 0.05, u);
const right = (f: V3) => 1 - left(f);

type Shape = (p: V3) => V3;
const inFrame =
  (fn: (f: V3) => V3): Shape =>
  (p) =>
    unframe(fn(frame(p)));

const shapes: Record<string, Shape> = {
  jawOpen: (p) => lerp3(p, turn(p, J, JAW_ANGLE), jawPart(p)),
  mouthClose: (p) => {
    const f = frame(p);
    return lerp3(p, turn(p, J, -JAW_ANGLE), lower(f) * lips(f, 0.16, 0.06));
  },
  mouthFunnel: inFrame((f) => {
    const k = lips(f, 0.2, 0.07);
    return [f[0] * (1 - 0.4 * k), f[1] + Math.tanh(f[1] / 0.004) * 0.035 * k, f[2] + 0.03 * k];
  }),
  mouthPucker: inFrame((f) => {
    const k = lips(f, 0.2, 0.07);
    return [f[0] * (1 - 0.55 * k), f[1] + Math.tanh(f[1] / 0.004) * 0.008 * k, f[2] + 0.05 * k];
  }),
  mouthRollLower: inFrame((f) => {
    const k = lips(f) * lower(f);
    return [f[0], f[1] + 0.006 * k, f[2] - 0.012 * k];
  }),
  mouthRollUpper: inFrame((f) => {
    const k = lips(f) * (1 - lower(f));
    return [f[0], f[1] - 0.006 * k, f[2] - 0.012 * k];
  }),
};
const sided = (name: string, fn: (f: V3, side: number) => V3) => {
  shapes[`${name}Left`] = inFrame((f) => {
    const k = left(f);
    const g = fn(f, 1);
    return [f[0] + (g[0] - f[0]) * k, f[1] + (g[1] - f[1]) * k, f[2] + (g[2] - f[2]) * k];
  });
  shapes[`${name}Right`] = inFrame((f) => {
    const k = right(f);
    const g = fn(f, -1);
    return [f[0] + (g[0] - f[0]) * k, f[1] + (g[1] - f[1]) * k, f[2] + (g[2] - f[2]) * k];
  });
};
sided("mouthPress", (f) => {
  const k = lips(f);
  return [f[0], f[1] * (1 - 0.7 * k), f[2] - 0.006 * k];
});
sided("mouthStretch", (f, s) => {
  const k = corner(f);
  return [f[0] + 0.03 * s * k, f[1] - 0.01 * k, f[2] - 0.004 * k];
});
sided("mouthSmile", (f, s) => {
  const k = corner(f);
  return [f[0] + 0.02 * s * k, f[1] + 0.035 * k, f[2] - 0.01 * k];
});
sided("mouthLowerDown", (f) => {
  const k = lower(f) * lips(f, 0.15, 0.05);
  return [f[0], f[1] - 0.03 * k, f[2] + 0.004 * k];
});
sided("mouthUpperUp", (f) => {
  const k = (1 - lower(f)) * lips(f, 0.15, 0.05);
  return [f[0], f[1] + 0.022 * k, f[2] + 0.004 * k];
});

const solid = { crease: 180, uv: false as const };
const target = (base: Poly, name: string, fn: Shape, normals = false) => {
  const m: Mesh = toMesh(deform(base, fn), solid);
  return normals ? { name, positions: m.positions, normals: m.normals } : { name, positions: m.positions };
};
const headTargets = Object.entries(shapes).map(([name, fn]) => target(head, name, fn, name === "jawOpen"));

// ------------------------------------------------------------------ hair, brows, mouth inside

const hair: Poly = poly();
{
  const cols = 56;
  const rows = 16;
  const line = (az: number) => {
    // Hairline elevation: a low fringe at the front, over the ears, low at the back.
    const front = Math.max(0, Math.cos(az));
    return -0.3 + 0.95 * front ** 1.2 + 0.08 * Math.cos(az * 4) * front;
  };
  const idx: number[][] = [];
  for (let i = 0; i <= rows; i++) {
    const row: number[] = [];
    for (let j = 0; j < cols; j++) {
      const az = (j / cols) * Math.PI * 2;
      const el = Math.PI / 2 - (Math.PI / 2 - line(az)) * (i / rows) ** 0.9;
      const d: V3 = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
      const lift = i === rows ? -0.004 : 0.028 + 0.01 * Math.sin(az * 7 + el * 5) * (i / rows);
      row.push(hair.verts.push(skin(unit(d), lift)) - 1);
    }
    idx.push(row);
  }
  const top = hair.verts.push(skin([0, 1, 0], 0.03)) - 1;
  for (let j = 0; j < cols; j++) hair.faces.push([top, idx[0][j], idx[0][(j + 1) % cols]]);
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) hair.faces.push([idx[i][j], idx[i + 1][j], idx[i + 1][(j + 1) % cols], idx[i][(j + 1) % cols]]);
}

const brow = (side: number): Poly => {
  const rings: V3[][] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const yaw = side * (0.16 + 0.42 * t);
    const pitch = 0.43 + 0.05 * Math.sin(t * Math.PI) - 0.03 * t;
    const d: V3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    const c = skin(d, 0.008);
    const n = unit(sub(c, C));
    const tangent = unit([Math.cos(yaw) * side, -0.05, -Math.sin(yaw) * side]);
    const up = unit(cross(n, tangent));
    const thick = 0.013 * Math.sin(0.15 + t * 2.8);
    const ring: V3[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ring.push(add(c, add(mul(up, Math.cos(a) * thick), mul(n, Math.sin(a) * thick * 0.5))));
    }
    rings.push(ring);
  }
  return loft(rings, { caps: true });
};

/** An arc band behind the lips: the teeth. */
const teeth = (rho: number, v0: number, v1: number, origin: V3): Poly => {
  const c = unframe([0, 0, -0.085]);
  const rings: V3[][] = [];
  for (let i = 0; i <= 14; i++) {
    const a = rad(-62 + (124 * i) / 14);
    const at = (dr: number, v: number) => sub(add(c, add(mul(X, Math.sin(a) * (rho + dr)), add(mul(A, Math.cos(a) * (rho + dr)), mul(U, v)))), origin);
    rings.push([at(0, v1), at(0, v0), at(-0.012, v0), at(-0.012, v1)]);
  }
  return loft(rings, { caps: true });
};
const at = (p: Poly, o: V3): Poly => ({ ...p, verts: p.verts.map((v) => add(v, o)) });
const ZERO: V3 = [0, 0, 0];
const upperTeeth = teeth(0.068, -0.012, 0.022, ZERO);
const lowerTeeth = teeth(0.062, -0.03, -0.002, J);
const tongue = at(ellipsoid(0.045, 0.014, 0.045, 6), sub(unframe([0, -0.024, -0.075]), J));
const tongueOut = target(tongue, "tongueOut", (p) => {
  const q = sub(p, sub(unframe([0, -0.024, -0.075]), J));
  return add(p, add(mul(A, 0.06 + 0.3 * Math.max(0, dot(q, A))), mul(U, -0.012)));
});
const mouthBag = at(
  deform(ellipsoid(1, 1, 1, 8), ([x, y, z]) => add(add(mul(X, x * 0.16), mul(U, y * 0.1)), mul(A, z * 0.09))),
  unframe([0, -0.02, -0.14]),
);

// ------------------------------------------------------------------ eyes and body

/** A lathe made around +Z instead of +Y. */
const facing = (p: Poly): Poly => ({ ...p, verts: p.verts.map(([x, y, z]) => [x, -z, y] as V3) });
const cap = (r: number, a0: number, a1: number, steps = 10, seg = 28) =>
  lathe(
    Array.from({ length: steps + 1 }, (_, i) => {
      const a = a1 + ((a0 - a1) * i) / steps;
      return [r * Math.sin(a), r * Math.cos(a)] as [number, number];
    }),
    { segments: seg },
  );
const EYE = 0.06;
const eyeball = facing(cap(EYE, 0, Math.PI, 16));
const iris = facing(cap(EYE * 1.006, 0, 0.56, 6));
const pupil = facing(cap(EYE * 1.013, 0, 0.25, 4));
// Lids are caps about +Y tipped back; the scene turns them shut about X.
const tipped = (p: Poly, deg: number): Poly => ({ ...p, verts: p.verts.map((v) => turn(v, ZERO, deg)) });
const upperLid = tipped(cap(EYE * 1.1, 0, rad(105), 12), -55);
const lowerLid = tipped(cap(EYE * 1.07, 0, rad(62), 8), 180);

const neck = lathe(
  [
    [0.115, -0.3],
    [0.105, -0.1],
    [0.1, 0.05],
    [0.105, 0.14],
    [0.1, 0.3],
  ],
  { segments: 28 },
);
const torso = lathe(
  [
    [0, -0.55],
    [0.3, -0.55],
    [0.33, -0.2],
    [0.36, 0.05],
    [0.33, 0.16],
    [0.22, 0.25],
    [0.1, 0.29],
    [0, 0.3],
  ],
  { segments: 40 },
);
const shoulders = deform(torso, ([x, y, z]) => [x * (1.25 + 0.2 * smooth(-0.1, 0.2, y)), y, z * 0.75]);

const eyeCenter = (side: number): V3 => add(C, mul(eyeDir(side), radius(eyeDir(side)) - 0.012 - 0.042));

const parts: GlbPart[] = [
  { name: "Head", mesh: toMesh(head, solid), targets: headTargets },
  { name: "Hair", mesh: toMesh(hair, solid) },
  { name: "BrowL", mesh: toMesh(brow(1), solid) },
  { name: "BrowR", mesh: toMesh(brow(-1), solid) },
  { name: "MouthInside", mesh: toMesh(mouthBag, solid) },
  { name: "TeethUpper", mesh: toMesh(upperTeeth, { crease: 50, uv: false }) },
  { name: "TeethLower", mesh: toMesh(lowerTeeth, { crease: 50, uv: false }) },
  { name: "Tongue", mesh: toMesh(tongue, solid), targets: [tongueOut] },
  { name: "Eye", mesh: toMesh(eyeball, solid) },
  { name: "Iris", mesh: toMesh(iris, solid) },
  { name: "Pupil", mesh: toMesh(pupil, solid) },
  { name: "LidUpper", mesh: toMesh(upperLid, solid) },
  { name: "LidLower", mesh: toMesh(lowerLid, solid) },
  { name: "Neck", mesh: toMesh(neck, solid) },
  { name: "Torso", mesh: toMesh(shoulders, solid) },
];

// ------------------------------------------------------------------ voice

const RATE = 22050;
type Ph = { f: [number, number, number]; bw: [number, number, number]; voice: number; hiss: number; amp: number; hissF?: [number, number] };
const vowel = (f1: number, f2: number, f3: number): Ph => ({ f: [f1, f2, f3], bw: [80, 100, 140], voice: 1, hiss: 0, amp: 1 });
const PH: Record<string, Ph> = {
  a: vowel(800, 1200, 2700),
  o: vowel(600, 900, 2600),
  u: vowel(340, 850, 2400),
  i: vowel(300, 2500, 3200),
  m: { f: [260, 1200, 2400], bw: [60, 300, 400], voice: 1, hiss: 0, amp: 0.22 },
  l: { f: [380, 1350, 2800], bw: [80, 140, 220], voice: 1, hiss: 0, amp: 0.45 },
  s: { f: [500, 1500, 2600], bw: [200, 200, 200], voice: 0, hiss: 0.5, amp: 0, hissF: [6500, 2500] },
  f: { f: [500, 1500, 2600], bw: [200, 200, 200], voice: 0, hiss: 0.18, amp: 0, hissF: [3500, 5000] },
  _: { f: [500, 1500, 2600], bw: [200, 200, 200], voice: 0, hiss: 0, amp: 0 },
};
const C4 = 261.6;
const semi = (n: number) => C4 * 2 ** (n / 12);
// [sound, seconds, pitch in semitones from middle C]
const song: [string, number, number][] = [
  ["_", 0.35, 0],
  ["m", 0.18, 0], ["a", 0.62, 0],
  ["l", 0.07, 2], ["a", 0.33, 2],
  ["l", 0.07, 4], ["a", 0.33, 4],
  ["l", 0.07, 7], ["o", 0.55, 7],
  ["_", 0.2, 7],
  ["m", 0.15, 5], ["u", 0.55, 5],
  ["f", 0.12, 4], ["i", 0.42, 4],
  ["s", 0.15, 2], ["a", 0.38, 2],
  ["l", 0.07, 0], ["a", 1.0, 0],
  ["_", 0.45, 0],
];

function sing(): Float32Array {
  const total = song.reduce((s, [, d]) => s + d, 0);
  const n = Math.round(total * RATE);
  const outBuf = new Float32Array(n);
  let seed = 0x2545f491;
  const noise = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  const res = () => ({ y1: 0, y2: 0 });
  const step = (st: { y1: number; y2: number }, x: number, f: number, bw: number) => {
    const T = 1 / RATE;
    const c = -Math.exp(-2 * Math.PI * bw * T);
    const b = 2 * Math.exp(-Math.PI * bw * T) * Math.cos(2 * Math.PI * f * T);
    const a = 1 - b - c;
    const y = a * x + b * st.y1 + c * st.y2;
    st.y2 = st.y1;
    st.y1 = y;
    return y;
  };
  const formants = [res(), res(), res()];
  const hissRes = res();
  let phase = 0;
  let glottal0 = 0;
  let hp = 0;
  let seg = 0;
  let segStart = 0;
  let noteStart = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    while (seg < song.length - 1 && t >= segStart + song[seg][1]) {
      segStart += song[seg][1];
      seg++;
      if (song[seg][2] !== song[seg - 1][2] || song[seg - 1][0] === "_") noteStart = segStart;
    }
    const [ph, , pitch] = song[seg];
    const prev = PH[seg > 0 ? song[seg - 1][0] : "_"];
    const cur = PH[ph];
    const into = t - segStart;
    const k = smooth(0, cur.amp === 0 || prev.amp === 0 ? 0.06 : 0.045, into);
    const mix = (a: number, b: number) => a + (b - a) * k;
    const prevPitch = seg > 0 ? song[seg - 1][2] : pitch;
    const glide = smooth(0, 0.07, t - noteStart);
    const f0base = semi(prevPitch + (pitch - prevPitch) * glide);
    const vib = 0.022 * smooth(0.25, 0.6, t - noteStart) * Math.sin(2 * Math.PI * 5.4 * (t - noteStart));
    const f0 = f0base * (1 + vib);
    phase += f0 / RATE;
    if (phase >= 1) phase -= 1;
    // Rosenberg glottal pulse, differentiated for lip radiation.
    const T1 = 0.42;
    const T2 = 0.16;
    const g = phase < T1 ? 0.5 * (1 - Math.cos((Math.PI * phase) / T1)) : phase < T1 + T2 ? Math.cos((Math.PI * (phase - T1)) / (2 * T2)) : 0;
    const src = g - glottal0;
    glottal0 = g;
    const voice = mix(prev.voice * prev.amp, cur.voice * cur.amp);
    let x = (src * 6 + 0.04 * noise()) * voice;
    for (let f = 0; f < 3; f++) x = step(formants[f], x, mix(prev.f[f], cur.f[f]), mix(prev.bw[f], cur.bw[f]));
    const hiss = mix(prev.hiss, cur.hiss);
    let h = 0;
    if (hiss > 1e-4) {
      const hf = cur.hissF ?? prev.hissF ?? [5000, 3000];
      const w = noise();
      h = step(hissRes, w - hp, hf[0], hf[1]) * hiss;
      hp = w;
    }
    const tail = Math.min(1, (total - t) / 0.05);
    outBuf[i] = (x * 0.9 + h) * tail;
  }
  let peak = 0;
  for (const s of outBuf) peak = Math.max(peak, Math.abs(s));
  for (let i = 0; i < n; i++) outBuf[i] = (outBuf[i] / peak) * 0.8;
  return outBuf;
}

function wav(samples: Float32Array): Uint8Array {
  const data = samples.length * 2;
  const b = new DataView(new ArrayBuffer(44 + data));
  const str = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  b.setUint32(4, 36 + data, true);
  str(8, "WAVE");
  str(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true);
  b.setUint32(28, RATE * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  str(36, "data");
  b.setUint32(40, data, true);
  samples.forEach((s, i) => b.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return new Uint8Array(b.buffer);
}

// ------------------------------------------------------------------ scene

const src = "face/juno.glb";
const model = (mesh: string) => ({ model: { src, mesh } });
const duration = song.reduce((s, [, d]) => s + d, 0);
const jawLocal = J;
const eyes = (side: number, name: string) => ({
  [`eye_${name}`]: { parent: "head", transform: { position: eyeCenter(side) } },
  [`eyeball_${name}`]: { parent: `eye_${name}`, mesh: { geometry: model("Eye"), material: "eye_white" } },
  [`iris_${name}`]: { parent: `eye_${name}`, mesh: { geometry: model("Iris"), material: "iris" } },
  [`pupil_${name}`]: { parent: `eye_${name}`, mesh: { geometry: model("Pupil"), material: "pupil" } },
  [`lid_${name}`]: { parent: "head", transform: { position: eyeCenter(side) }, mesh: { geometry: model("LidUpper"), material: "skin" } },
  [`lid_low_${name}`]: { parent: "head", transform: { position: eyeCenter(side) }, mesh: { geometry: model("LidLower"), material: "skin" } },
});
const round = (v: V3): V3 => v.map((x) => Math.round(x * 1e4) / 1e4) as V3;

export const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0.32, 1.86, 2.3], target: [0, 1.62, 0], fov: 32 },
  // The studio map's softbox edges show on the round chin; soft directional light reads better here.
  environment: { background: { radial_gradient: { inner: "#3a2f4f", outer: "#0e0b16" } }, reflections: "none" },
  lighting: { rig: "studio_soft" },
  audio: [{ src: "face/juno-song.wav" }],
  materials: {
    skin: { color: "#e9a77f", roughness: 0.55 },
    hair: { color: "#3b2418", roughness: 0.6 },
    brow: { color: "#2e1b12", roughness: 0.7 },
    mouth: { color: "#4a1420", roughness: 0.8 },
    teeth: { color: "#f4efe6", roughness: 0.35 },
    tongue: { color: "#c45a62", roughness: 0.5 },
    eye_white: { color: "#f6f3ee", roughness: 0.15 },
    iris: { color: "#3c7a5a", roughness: 0.2 },
    pupil: { color: "#08080c", roughness: 0.1 },
    shirt: { color: "#e2c14b", roughness: 0.7 },
  },
  nodes: {
    juno: {},
    chest: { parent: "juno", transform: { position: [0, 1.0, 0] }, mesh: { geometry: model("Torso"), material: "shirt" } },
    neck: { parent: "chest", transform: { position: [0, 0.3, 0] }, mesh: { geometry: model("Neck"), material: "skin" } },
    head: {
      parent: "neck",
      transform: { position: [0, 0.12, 0] },
      mesh: { geometry: model("Head"), material: "skin" },
      face: {
        blink: { lids: ["lid_l", "lid_r"], lid_angle: 72, at: [3.05] },
        eyes: { nodes: ["eye_l", "eye_r"], look_at: "gaze" },
        head: { node: "head", neck: "neck", look_at: "gaze", range: [35, 20] },
        breathe: { node: "chest", rate: 16, angle: 1.2 },
      },
    },
    hair: { parent: "head", mesh: { geometry: model("Hair"), material: "hair" } },
    brow_l: { parent: "head", mesh: { geometry: model("BrowL"), material: "brow" } },
    brow_r: { parent: "head", mesh: { geometry: model("BrowR"), material: "brow" } },
    mouth: { parent: "head", mesh: { geometry: model("MouthInside"), material: "mouth" } },
    teeth_top: { parent: "head", mesh: { geometry: model("TeethUpper"), material: "teeth" } },
    jaw: { parent: "head", transform: { position: round(jawLocal) } },
    teeth_bottom: { parent: "jaw", mesh: { geometry: model("TeethLower"), material: "teeth" } },
    tongue: { parent: "jaw", mesh: { geometry: model("Tongue"), material: "tongue" } },
    ...eyes(1, "l"),
    ...eyes(-1, "r"),
    // What Juno looks at: the lens, then up and away on the high note.
    gaze: { transform: { position: [0.32, 1.86, 2.3] } },
  },
  timeline: {
    duration: Math.round(duration * 100) / 100,
    tracks: {
      gaze: track("gaze", "position", [
        key(0, [0.32, 1.86, 2.3]),
        key(1.9, [0.32, 1.86, 2.3]),
        key(2.4, [-0.5, 2.3, 1.6], "ease_in_out_sine"),
        key(3.0, [-0.4, 2.2, 1.7]),
        key(3.6, [0.32, 1.86, 2.3], "ease_in_out_sine"),
      ]),
      brows: track("brow_l", "position", [key(0, [0, 0, 0]), key(1.9, [0, 0, 0]), key(2.3, [0, 0.012, 0]), key(3.0, [0, 0.012, 0]), key(3.4, [0, 0, 0])]),
      brows_r: track("brow_r", "position", [key(0, [0, 0, 0]), key(1.9, [0, 0, 0]), key(2.3, [0, 0.012, 0]), key(3.0, [0, 0.012, 0]), key(3.4, [0, 0, 0])]),
    },
    lipsync: {
      song: { target: "head", audio: 0, jaw: { node: "jaw", angle: JAW_ANGLE }, visemes: [] },
    },
  },
});

if (import.meta.main) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "juno.glb"), toGlb(parts, { quantize: true }));
  writeFileSync(join(out, "juno-song.wav"), wav(sing()));
  console.log(JSON.stringify(scene, null, 2));
}

export default scene;

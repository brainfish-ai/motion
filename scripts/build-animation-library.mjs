#!/usr/bin/env node
// Build the bundled humanoid animation library and the example characters
// from the CC0 Universal Animation Library (Quaternius) source files.
//
//   node scripts/build-animation-library.mjs library UAL1_Standard_RM.glb UAL2_Standard_RM.glb out.glb
//   node scripts/build-animation-library.mjs strip in.glb out.glb
//
// `library` keeps the skeleton (no mesh) and the clips listed below under
// snake_case names, with rotations stored as normalized 16-bit integers,
// keys the clip doesn't need dropped (each joint's error moves the far end
// of its chain by under 0.04 mm, so hands and fingertips don't wobble; at
// most ~0.1 degrees or 0.5 mm), scale channels and constant channels
// removed, and translation kept only
// where a bone actually moves (root and pelvis). It adds `wave`, authored
// here over `idle`. `strip` drops a character file's animations and second
// UV set and stores skin weights as normalized bytes.
//
// scripts/fetch-animation-sources.sh downloads the source files.
import { readFileSync, writeFileSync } from "node:fs";

// Library name: [source file (0 or 1), clip in that file].
const CLIPS = {
  idle: [0, "Idle_Loop"],
  idle_talking: [0, "Idle_Talking_Loop"],
  idle_arms_crossed: [1, "Idle_FoldArms_Loop"],
  idle_phone: [1, "Idle_TalkingPhone_Loop"],
  walk: [0, "Walk_Loop"],
  walk_formal: [0, "Walk_Formal_Loop"],
  walk_carry: [1, "Walk_Carry_Loop"],
  jog: [0, "Jog_Fwd_Loop"],
  sprint: [0, "Sprint_Loop"],
  crouch_idle: [0, "Crouch_Idle_Loop"],
  crouch_walk: [0, "Crouch_Fwd_Loop"],
  sit_down: [0, "Sitting_Enter"],
  sit: [0, "Sitting_Idle_Loop"],
  sit_talking: [0, "Sitting_Talking_Loop"],
  stand_up: [0, "Sitting_Exit"],
  yes: [1, "Yes"],
  no: [1, "Idle_No_Loop"],
  dance: [0, "Dance_Loop"],
  jump_start: [0, "Jump_Start"],
  jump: [0, "Jump_Loop"],
  jump_land: [0, "Jump_Land"],
  interact: [0, "Interact"],
  pick_up: [0, "PickUp_Table"],
  push: [0, "Push_Loop"],
  throw: [1, "OverhandThrow"],
  punch_jab: [0, "Punch_Jab"],
  punch_cross: [0, "Punch_Cross"],
  hit_chest: [0, "Hit_Chest"],
  hit_head: [0, "Hit_Head"],
  death: [0, "Death01"],
  get_up: [1, "LayToIdle"],
  roll: [0, "Roll"],
  climb_up: [1, "ClimbUp_1m"],
  kneel_work: [0, "Fixing_Kneeling"],
  swim: [0, "Swim_Fwd_Loop"],
  zombie_walk: [1, "Zombie_Walk_Fwd_Loop"],
  zombie_idle: [1, "Zombie_Idle_Loop"],
};
const ROT_TOL = 0.0017; // radians
const POS_TOL = 0.0005; // metres
// A joint's rotation error, times its reach (rest distance to its farthest
// descendant), is how far the end of its chain drifts. Errors from every
// joint up a chain add up at the hand, and each dropped key is a kink there.
const REACH_TOL = 0.00004; // metres

// --- GLB reading -----------------------------------------------------------

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

function readGlb(path) {
  const b = readFileSync(path);
  if (b.toString("latin1", 0, 4) !== "glTF") throw new Error(`${path}: not a GLB`);
  const jl = b.readUInt32LE(12);
  const json = JSON.parse(b.toString("utf8", 20, 20 + jl));
  const o = 20 + jl;
  const bl = b.readUInt32LE(o);
  const bin = b.subarray(o + 8, o + 8 + bl);
  return { json, bin };
}

/** Accessor `i` as an array of tuples of numbers (normalized ints scaled). */
function accessor(g, i) {
  const a = g.json.accessors[i];
  const v = g.json.bufferViews[a.bufferView];
  const T = COMP[a.componentType];
  const n = WIDTH[a.type];
  const size = T.BYTES_PER_ELEMENT;
  const stride = v.byteStride || n * size;
  const base = g.bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(g.bin.buffer);
  const read = {
    5120: (o) => dv.getInt8(o),
    5121: (o) => dv.getUint8(o),
    5122: (o) => dv.getInt16(o, true),
    5123: (o) => dv.getUint16(o, true),
    5125: (o) => dv.getUint32(o, true),
    5126: (o) => dv.getFloat32(o, true),
  }[a.componentType];
  const norm = a.normalized ? NORM[a.componentType] : 0;
  const out = [];
  for (let e = 0; e < a.count; e++) {
    const t = [];
    for (let c = 0; c < n; c++) {
      const x = read(base + e * stride + c * size);
      t.push(norm ? Math.max(x / norm, -1) : x);
    }
    out.push(t);
  }
  return out;
}

// --- GLB writing -----------------------------------------------------------

class Writer {
  constructor(json) {
    this.json = json;
    json.buffers = [{ byteLength: 0 }];
    json.bufferViews = [];
    json.accessors = [];
    this.chunks = [];
    this.length = 0;
  }
  /** Appends `bytes` to shared view `key` (one per kind of data). */
  shared(key, bytes) {
    this.pools ??= new Map();
    if (!this.pools.has(key)) this.pools.set(key, { parts: [], length: 0 });
    const pool = this.pools.get(key);
    const at = pool.length;
    pool.parts.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    pool.length += bytes.byteLength;
    return { key, at };
  }
  view(bytes, target) {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) {
      this.chunks.push(Buffer.alloc(pad));
      this.length += pad;
    }
    const v = { buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength };
    if (target) v.target = target;
    this.chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    this.length += bytes.byteLength;
    this.json.bufferViews.push(v);
    return this.json.bufferViews.length - 1;
  }
  /** Writes tuples `rows` as `type` with component type `comp`. */
  accessor(rows, type, comp, { normalized = false, minmax = false, target, pool } = {}) {
    const n = WIDTH[type];
    const T = COMP[comp];
    const arr = new T(rows.length * n);
    const scale = normalized ? NORM[comp] : 1;
    rows.forEach((r, e) => {
      for (let c = 0; c < n; c++) arr[e * n + c] = normalized ? Math.round(r[c] * scale) : r[c];
    });
    const a = pool ? { pool: this.shared(pool, arr) } : { bufferView: this.view(arr, target) };
    Object.assign(a, { componentType: comp, count: rows.length, type });
    if (normalized) a.normalized = true;
    if (minmax) {
      a.min = Array.from({ length: n }, (_, c) => Math.min(...rows.map((r) => (normalized ? Math.round(r[c] * scale) / scale : Math.fround(r[c])))));
      a.max = Array.from({ length: n }, (_, c) => Math.max(...rows.map((r) => (normalized ? Math.round(r[c] * scale) / scale : Math.fround(r[c])))));
    }
    this.json.accessors.push(a);
    return this.json.accessors.length - 1;
  }
  glb() {
    for (const [, pool] of this.pools ?? []) {
      const view = this.view(Buffer.concat(pool.parts));
      pool.view = view;
    }
    for (const a of this.json.accessors) {
      if (!a.pool) continue;
      const { key, at } = a.pool;
      delete a.pool;
      const bufferView = this.pools.get(key).view;
      const rest = { ...a };
      for (const k of Object.keys(a)) delete a[k];
      Object.assign(a, { bufferView, byteOffset: at }, rest);
      if (!at) delete a.byteOffset;
    }
    const bin = Buffer.concat(this.chunks);
    const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
    this.json.buffers[0].byteLength = bin.length;
    let text = Buffer.from(JSON.stringify(this.json));
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
    const head = Buffer.alloc(12);
    head.write("glTF", 0, "latin1");
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(12 + 8 + text.length + 8 + binPad.length, 8);
    const ch = (len, type) => {
      const h = Buffer.alloc(8);
      h.writeUInt32LE(len, 0);
      h.writeUInt32LE(type, 4);
      return h;
    };
    return Buffer.concat([head, ch(text.length, 0x4e4f534a), text, ch(binPad.length, 0x004e4942), binPad]);
  }
}

// --- Math ------------------------------------------------------------------

const qmul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
const qconj = ([x, y, z, w]) => [-x, -y, -z, w];
const qnorm = (q) => {
  const l = Math.hypot(...q) || 1;
  return q.map((c) => c / l);
};
const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const qrot = (q, v) => qmul(qmul(q, [...v, 0]), qconj(q)).slice(0, 3);
const qaxis = ([x, y, z], a) => {
  const s = Math.sin(a / 2);
  return [x * s, y * s, z * s, Math.cos(a / 2)];
};
function slerp(a, b, u) {
  let d = qdot(a, b);
  if (d < 0) {
    b = b.map((c) => -c);
    d = -d;
  }
  if (d > 0.9995) return qnorm(a.map((c, i) => c + (b[i] - c) * u));
  const th = Math.acos(d);
  const s = Math.sin(th);
  const wa = Math.sin((1 - u) * th) / s;
  const wb = Math.sin(u * th) / s;
  return a.map((c, i) => c * wa + b[i] * wb);
}
const vsub = (a, b) => a.map((c, i) => c - b[i]);
const vadd = (a, b) => a.map((c, i) => c + b[i]);
const vscale = (a, k) => a.map((c) => c * k);
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
const vnorm = (v) => vscale(v, 1 / (Math.hypot(...v) || 1));
/** Shortest rotation taking unit `a` to unit `b`. */
function arc(a, b) {
  const d = vdot(a, b);
  if (d < -0.99999) {
    const ax = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    return qaxis(vnorm(vcross(a, ax)), Math.PI);
  }
  return qnorm([...vcross(a, b), 1 + d]);
}

// --- Skeleton --------------------------------------------------------------

function skeleton(g) {
  const nodes = g.json.nodes.map((n) => ({
    name: n.name,
    parent: -1,
    t: n.translation || [0, 0, 0],
    r: n.rotation || [0, 0, 0, 1],
    s: n.scale || [1, 1, 1],
    mesh: n.mesh,
    children: n.children || [],
  }));
  nodes.forEach((n, i) => n.children.forEach((c) => (nodes[c].parent = i)));
  return nodes;
}

/** World (position, rotation) of every node for local poses `pose`. */
function world(nodes, pose) {
  const out = new Array(nodes.length);
  const at = (i) => {
    if (out[i]) return out[i];
    const { t, r } = pose[i];
    const p = nodes[i].parent;
    if (p < 0) return (out[i] = { p: t, r });
    const w = at(p);
    return (out[i] = { p: vadd(w.p, qrot(w.r, t)), r: qnorm(qmul(w.r, r)) });
  };
  nodes.forEach((_, i) => at(i));
  return out;
}

function clipChannels(g, name) {
  const a = g.json.animations.find((x) => x.name === name);
  if (!a) throw new Error(`no clip ${name}`);
  return a.channels.map((c) => {
    const s = a.samplers[c.sampler];
    if ((s.interpolation || "LINEAR") !== "LINEAR") throw new Error(`${name}: ${s.interpolation} keys`);
    return { node: c.target.node, path: c.target.path, times: accessor(g, s.input).map((x) => x[0]), values: accessor(g, s.output) };
  });
}

function sample(ch, t) {
  const { times, values } = ch;
  if (t <= times[0]) return values[0];
  const last = times.length - 1;
  if (t >= times[last]) return values[last];
  let k = 1;
  while (times[k] < t) k++;
  const u = (t - times[k - 1]) / (times[k] - times[k - 1]);
  if (ch.path === "rotation") return slerp(values[k - 1], values[k], u);
  return values[k - 1].map((c, i) => c + (values[k][i] - c) * u);
}

// --- Key reduction ---------------------------------------------------------

function err(path, a, b) {
  if (path === "rotation") return 2 * Math.acos(Math.min(1, Math.abs(qdot(a, b))));
  return Math.hypot(...vsub(a, b));
}

/** Indices of the keys to keep so linear (slerp) playback stays in `tol`. */
function reduce(path, times, values, tol) {
  const keep = new Set([0, times.length - 1]);
  const lerp = (a, b, u) => (path === "rotation" ? slerp(a, b, u) : a.map((c, i) => c + (b[i] - c) * u));
  const split = (a, b) => {
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const u = (times[k] - times[a]) / (times[b] - times[a]);
      const e = err(path, lerp(values[a], values[b], u), values[k]);
      if (e > worst) {
        worst = e;
        at = k;
      }
    }
    if (worst > tol) {
      keep.add(at);
      split(a, at);
      split(at, b);
    }
  };
  split(0, times.length - 1);
  return [...keep].sort((x, y) => x - y);
}

// --- The wave --------------------------------------------------------------

/** A looping right-hand wave over `idle`'s body motion. */
function wave(nodes, idle, duration) {
  const id = (n) => nodes.findIndex((x) => x.name === n);
  const [upper, lower, hand, thighL, thighR, pelvis, head] = ["upperarm_r", "lowerarm_r", "hand_r", "thigh_l", "thigh_r", "pelvis", "Head"].map(id);
  const rest = world(nodes, nodes);
  const left = vnorm(vsub(rest[thighL].p, rest[thighR].p));
  const up = vnorm(vsub(rest[head].p, rest[pelvis].p));
  const forward = vnorm(vcross(left, up));
  const right = vscale(left, -1);
  const fps = 30;
  const frames = Math.round(duration * fps) + 1;
  const times = [];
  const rot = { [upper]: [], [lower]: [], [hand]: [] };
  const byNode = new Map(idle.map((c) => [`${c.node}/${c.path}`, c]));
  const waves = 4;
  for (let f = 0; f < frames; f++) {
    const t = (duration * f) / (frames - 1);
    times.push(t);
    const pose = nodes.map((n, i) => ({
      t: byNode.has(`${i}/translation`) ? sample(byNode.get(`${i}/translation`), t) : n.t,
      r: byNode.has(`${i}/rotation`) ? sample(byNode.get(`${i}/rotation`), t) : n.r,
    }));
    const phase = Math.sin((2 * Math.PI * waves * t) / duration);
    const breathe = 0.03 * Math.sin((2 * Math.PI * t) / duration);
    const aim = (i, child, dir) => {
      const w = world(nodes, pose);
      const cur = vnorm(vsub(w[child].p, w[i].p));
      const turned = qnorm(qmul(arc(cur, vnorm(dir)), w[i].r));
      const parent = w[nodes[i].parent].r;
      pose[i] = { ...pose[i], r: qnorm(qmul(qconj(parent), turned)) };
    };
    aim(upper, lower, vadd(vadd(vscale(right, 0.78), vscale(up, 0.5 + breathe)), vscale(forward, 0.28)));
    const sway = qaxis(forward, 0.38 * phase);
    aim(lower, hand, qrot(sway, vadd(vadd(up, vscale(right, 0.12)), vscale(forward, 0.18))));
    // Palm toward the viewer: twist the hand about the forearm so its
    // palm normal faces forward.
    const w = world(nodes, pose);
    const along = vnorm(vsub(w[hand].p, w[lower].p));
    const palm = qrot(w[hand].r, [1, 0, 0]);
    const want = vnorm(vsub(forward, vscale(along, vdot(forward, along))));
    const have = vnorm(vsub(palm, vscale(along, vdot(palm, along))));
    const twist = arc(have, want);
    const handWorld = qnorm(qmul(twist, w[hand].r));
    const fingers = qaxis(left, 0.18 * phase);
    pose[hand] = { ...pose[hand], r: qnorm(qmul(qconj(w[lower].r), qmul(fingers, handWorld))) };
    for (const i of [upper, lower, hand]) rot[i].push(pose[i].r);
  }
  const out = idle.filter((c) => !(c.path === "rotation" && c.node in rot));
  for (const i of [upper, lower, hand]) out.push({ node: i, path: "rotation", times, values: rot[i] });
  return out;
}

// --- Commands --------------------------------------------------------------

function library(srcA, srcB, outPath) {
  const g = [readGlb(srcA), readGlb(srcB)];
  const names = (x) => x.json.nodes.map((n) => n.name).join();
  if (names(g[0]) !== names(g[1])) throw new Error("the two files have different skeletons");
  const nodes = skeleton(g[0]);
  const keep = nodes.map((n) => n.mesh === undefined && !/_leaf/.test(n.name));
  const remap = [];
  nodes.forEach((n, i) => keep[i] && (remap[i] = remap.filter((x) => x !== undefined).length));
  const outNodes = nodes
    .map((n, i) => {
      if (!keep[i]) return null;
      const o = { name: n.name };
      if (n.t.some((c) => Math.abs(c) > 1e-7)) o.translation = n.t.map(Math.fround);
      if (Math.abs(n.r[3]) < 1 - 1e-7) o.rotation = n.r.map(Math.fround);
      const kids = n.children.filter((c) => keep[c]).map((c) => remap[c]);
      if (kids.length) o.children = kids;
      return o;
    })
    .filter(Boolean);
  const json = {
    asset: {
      version: "2.0",
      generator: "motion-sdk scripts/build-animation-library.mjs",
      copyright: "CC0 1.0. Universal Animation Library and Universal Animation Library 2 by Quaternius (quaternius.com); `wave` by Motion SDK contributors, CC0 1.0.",
    },
    scene: 0,
    scenes: [{ nodes: nodes.map((n, i) => (n.parent < 0 && keep[i] ? remap[i] : -1)).filter((x) => x >= 0) }],
    nodes: outNodes,
    animations: [],
  };
  const w = new Writer(json);
  const report = [];
  const inputs = new Map();
  const rest = world(nodes, nodes);
  const reach = nodes.map(() => 0);
  nodes.forEach((n, i) => {
    for (let p = n.parent; p >= 0; p = nodes[p].parent) reach[p] = Math.max(reach[p], Math.hypot(...vsub(rest[i].p, rest[p].p)));
  });
  const rotTol = (i) => Math.min(ROT_TOL, REACH_TOL / Math.max(reach[i], 0.01));
  const add = (name, channels) => {
    const anim = { name, samplers: [], channels: [] };
    let keys = 0;
    const start = Math.min(...channels.map((c) => c.times[0]));
    for (const c of channels) {
      if (!keep[c.node] || c.path === "weights") continue;
      const n = nodes[c.node];
      if (c.path === "scale") {
        if (c.values.some((v) => v.some((x) => Math.abs(x - 1) > 1e-3))) throw new Error(`${name}: scale keys on ${n.name}`);
        continue;
      }
      const rest = c.path === "rotation" ? n.r : n.t;
      let values = c.values;
      if (c.path === "rotation") {
        values = values.map((q) => qnorm(q));
        for (let k = 1; k < values.length; k++) if (qdot(values[k - 1], values[k]) < 0) values[k] = values[k].map((x) => -x);
      }
      const tol = c.path === "rotation" ? rotTol(c.node) : POS_TOL;
      if (values.every((v) => err(c.path, v, rest) < tol * 0.5)) continue;
      const times = c.times.map((t) => t - start);
      const flat = values.every((v) => err(c.path, v, values[0]) < tol * 0.5);
      const ks = flat ? [0] : reduce(c.path, times, values, tol);
      keys += ks.length;
      const key = ks.map((k) => Math.fround(times[k])).join();
      if (!inputs.has(key)) inputs.set(key, w.accessor(ks.map((k) => [times[k]]), "SCALAR", 5126, { minmax: true, pool: "time" }));
      const input = inputs.get(key);
      const output =
        c.path === "rotation"
          ? w.accessor(ks.map((k) => values[k]), "VEC4", 5122, { normalized: true, pool: "rotation" })
          : w.accessor(ks.map((k) => values[k]), "VEC3", 5126, { pool: "translation" });
      anim.samplers.push({ input, output });
      anim.channels.push({ sampler: anim.samplers.length - 1, target: { node: remap[c.node], path: c.path } });
    }
    json.animations.push(anim);
    report.push(`${name.padEnd(18)} ${String(anim.channels.length).padStart(3)} channels ${String(keys).padStart(6)} keys`);
  };
  for (const [name, [file, clip]] of Object.entries(CLIPS)) add(name, clipChannels(g[file], clip));
  const idle = clipChannels(g[0], CLIPS.idle[1]);
  add("wave", wave(nodes, idle, Math.max(...idle.map((c) => c.times[c.times.length - 1]))));
  json.animations.sort((a, b) => a.name.localeCompare(b.name));
  const bytes = w.glb();
  writeFileSync(outPath, bytes);
  console.log(report.join("\n"));
  console.log(`${json.animations.length} clips, ${bytes.length} bytes -> ${outPath}`);
}

function strip(inPath, outPath) {
  const g = readGlb(inPath);
  const src = g.json;
  const textured = (src.materials || []).some((m) => JSON.stringify(m).includes('"index"'));
  const json = { asset: { ...src.asset, generator: "motion-sdk scripts/build-animation-library.mjs strip" } };
  for (const k of ["scene", "scenes", "nodes", "materials", "samplers", "textures", "images"]) if (src[k] !== undefined) json[k] = structuredClone(src[k]);
  const w = new Writer(json);
  json.meshes = src.meshes.map((m) => ({
    ...m,
    primitives: m.primitives.map((p) => {
      const attributes = {};
      for (const [k, i] of Object.entries(p.attributes)) {
        if (k === "TEXCOORD_1" || (k === "TEXCOORD_0" && !textured)) continue;
        const rows = accessor(g, i);
        if (k === "WEIGHTS_0") {
          attributes[k] = w.accessor(
            rows.map((r) => {
              const s = r.reduce((a, b) => a + b, 0) || 1;
              const q = r.map((x) => Math.round((x / s) * 255));
              q[q.indexOf(Math.max(...q))] += 255 - q.reduce((a, b) => a + b, 0);
              return q.map((x) => x / 255);
            }),
            "VEC4",
            5121,
            { normalized: true, target: 34962 },
          );
        } else if (k === "JOINTS_0") {
          attributes[k] = w.accessor(rows, "VEC4", Math.max(...rows.flat()) < 256 ? 5121 : 5123, { target: 34962 });
        } else {
          attributes[k] = w.accessor(rows, src.accessors[i].type, 5126, { minmax: k === "POSITION", target: 34962 });
        }
      }
      const out = { ...p, attributes };
      if (p.indices !== undefined) {
        const idx = accessor(g, p.indices).map((x) => x);
        out.indices = w.accessor(idx, "SCALAR", Math.max(...idx.flat()) < 65536 ? 5123 : 5125, { target: 34963 });
      }
      return out;
    }),
  }));
  json.skins = (src.skins || []).map((s) => ({
    ...s,
    inverseBindMatrices: s.inverseBindMatrices === undefined ? undefined : w.accessor(accessor(g, s.inverseBindMatrices), "MAT4", 5126),
  }));
  if (json.images) {
    json.images = json.images.map((im) => {
      if (im.bufferView === undefined) return im;
      const v = src.bufferViews[im.bufferView];
      const bytes = g.bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
      return { ...im, bufferView: w.view(new Uint8Array(bytes)) };
    });
  }
  const bytes = w.glb();
  writeFileSync(outPath, bytes);
  console.log(`${bytes.length} bytes -> ${outPath}`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "library" && args.length === 3) library(...args);
else if (cmd === "strip" && args.length === 2) strip(...args);
else {
  console.error("usage: build-animation-library.mjs library UAL1_Standard_RM.glb UAL2_Standard_RM.glb out.glb\n       build-animation-library.mjs strip in.glb out.glb");
  process.exit(1);
}

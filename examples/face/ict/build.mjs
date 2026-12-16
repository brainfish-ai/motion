#!/usr/bin/env node
// Builds `head.glb` here from the ICT Face Model Light (USC ICT-FaceKit, MIT,
// see LICENSE.md): the neutral mesh and its 53 expression shapes.
//
//   node examples/face/ict/build.mjs [cache dir]
//
// The source files are fetched from one pinned commit and checked against
// `files.sha256`; nothing downloaded is committed. The cache dir (default
// `target/ict-facekit`) keeps them between runs, and `head.glb` is skipped
// when it is newer than this script and the manifest.
//
// The model is in centimetres, Y up, facing +Z. This writes metres, renames
// the shapes the ARKit way (`browDown_L` to `browDownLeft`), joins the split
// `browInnerUp` and `cheekPuff` halves into one shape each, and splits the
// head by material into meshes `Skin`, `Teeth` and `Gums` (gums, tongue and
// mouth). Every mesh carries every shape, with positions and normals; a
// shape that leaves a mesh alone has no data there. The lash cards and the
// tear, cornea, eye-blend and occlusion layers are left out: they need
// textures. The eyeball (the model's iris material, painted by a texture
// this model lacks) is cut by angle from its axis into `EyeWhiteLeft`,
// `IrisLeft` and `PupilLeft` (and `...Right`). The expression shapes never
// move the eyeballs, so each eye's meshes are centred on the eyeball, its
// centre stored as `extras.pivot` (metres, model space) for the scene to
// turn it as a node.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const COMMIT = "da5f95a607f5e6b37755b38d3385d7f2853732e5";
const BASE = `https://raw.githubusercontent.com/USC-ICT/ICT-FaceKit/${COMMIT}/`;
const cache = process.argv[2] ?? join(root, "target/ict-facekit");
const out = join(here, "head.glb");

const manifest = join(here, "files.sha256");
const files = readFileSync(manifest, "utf8")
  .trim()
  .split("\n")
  .map((l) => l.split(/\s+/))
  .map(([sha, path]) => ({ sha, path }));

const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);
if (mtime(out) > Math.max(mtime(manifest), mtime(fileURLToPath(import.meta.url)))) {
  console.log(`${out} is up to date`);
  process.exit(0);
}

async function fetchChecked({ sha, path }) {
  const local = join(cache, path);
  const ok = (buf) => createHash("sha256").update(buf).digest("hex") === sha;
  if (existsSync(local)) {
    const buf = readFileSync(local);
    if (ok(buf)) return buf;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(BASE + path);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!ok(buf)) throw new Error(`${path}: sha256 does not match files.sha256`);
      mkdirSync(dirname(local), { recursive: true });
      writeFileSync(local, buf);
      return buf;
    } catch (e) {
      if (attempt >= 3 || /sha256/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
}

const sources = new Map();
for (let i = 0; i < files.length; i += 8) {
  const batch = files.slice(i, i + 8);
  const bufs = await Promise.all(batch.map(fetchChecked));
  batch.forEach((f, k) => sources.set(f.path, bufs[k]));
}
const license = sources.get("LICENSE").toString("utf8");
if (!/^MIT License/.test(license) || !/USC Institute for Creative Technologies/.test(license)) {
  throw new Error("LICENSE is not the MIT licence of USC ICT");
}

/** Vertex positions (metres) and, for the neutral mesh, faces by material. */
function parse(buf, faces) {
  const text = buf.toString("latin1");
  const pos = [];
  const groups = new Map();
  let material = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("v ")) {
      const [, x, y, z] = line.trim().split(/\s+/);
      pos.push(+x * 0.01, +y * 0.01, +z * 0.01);
    } else if (!faces) {
      continue;
    } else if (line.startsWith("usemtl ")) {
      material = line.slice(7).trim();
    } else if (line.startsWith("f ")) {
      const v = line
        .trim()
        .split(/\s+/)
        .slice(1)
        .map((c) => parseInt(c, 10) - 1);
      if (!groups.has(material)) groups.set(material, []);
      const g = groups.get(material);
      for (let k = 1; k + 1 < v.length; k++) g.push(v[0], v[k], v[k + 1]);
    }
  }
  return { pos: new Float32Array(pos), groups };
}

const neutral = parse(sources.get("FaceXModel/generic_neutral_mesh.obj"), true);
const count = neutral.pos.length / 3;
const allFaces = [...neutral.groups.values()].flat();

/** Smooth, area-weighted vertex normals over the whole head. */
function normals(pos) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < allFaces.length; i += 3) {
    const [a, b, c] = [allFaces[i], allFaces[i + 1], allFaces[i + 2]].map((v) => v * 3);
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v + k] += f[k];
  }
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1;
    for (let k = 0; k < 3; k++) n[v + k] /= l;
  }
  return n;
}
const baseNormals = normals(neutral.pos);

const arkit = (name) => name.replace(/_L$/, "Left").replace(/_R$/, "Right");
const joined = new Set(["browInnerUp", "cheekPuff"]);
/** Shape name to its per-vertex position and normal offsets. */
const shapes = new Map();
for (const { path } of files) {
  const m = path.match(/^FaceXModel\/(.+)\.obj$/);
  if (!m || m[1] === "generic_neutral_mesh") continue;
  const half = m[1].replace(/_[LR]$/, "");
  const name = joined.has(half) ? half : arkit(m[1]);
  const { pos } = parse(sources.get(path), false);
  if (pos.length !== neutral.pos.length) throw new Error(`${path}: ${pos.length / 3} vertices, not ${count}`);
  const nrm = normals(pos);
  const d = shapes.get(name) ?? { pos: new Float32Array(pos.length), nrm: new Float32Array(pos.length) };
  for (let i = 0; i < pos.length; i++) {
    d.pos[i] += pos[i] - neutral.pos[i];
    d.nrm[i] += nrm[i] - baseNormals[i];
  }
  shapes.set(name, d);
}
const names = [...shapes.keys()].sort();

const meshes = [
  ["Skin", ["M_Face", "M_BackHead"]],
  ["Teeth", ["M_Teeth"]],
  ["Gums", ["M_GumsTongue"]],
];
/** The pupil's and the iris's edges, degrees from the eyeball's axis (+Z), where its radius steps. */
const PUPIL = 10;
const IRIS = 27;
for (const side of ["Left", "Right"]) {
  const ball = `M_Iris${side}`;
  meshes.push(
    [`EyeWhite${side}`, [ball], ball, (deg) => deg >= IRIS],
    [`Iris${side}`, [ball], ball, (deg) => deg >= PUPIL && deg < IRIS],
    [`Pupil${side}`, [ball], ball, (deg) => deg < PUPIL],
  );
}

/** The middle of a material's bounding box: an eyeball's centre. */
function centre(material) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of neutral.groups.get(material)) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], neutral.pos[v * 3 + k]);
      max[k] = Math.max(max[k], neutral.pos[v * 3 + k]);
    }
  }
  return min.map((m, k) => Math.round(((m + max[k]) / 2) * 1e5) / 1e5);
}

const chunks = [];
let length = 0;
const views = [];
const accessors = [];
function view(bytes) {
  const pad = (4 - (length % 4)) % 4;
  if (pad) chunks.push(Buffer.alloc(pad)), (length += pad);
  views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength });
  chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  length += bytes.byteLength;
  return views.length - 1;
}
function vec3(data, n, bounds) {
  const a = { componentType: 5126, count: n, type: "VEC3" };
  if (data) a.bufferView = view(data);
  if (bounds) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n * 3; i++) {
      min[i % 3] = Math.min(min[i % 3], data[i]);
      max[i % 3] = Math.max(max[i % 3], data[i]);
    }
    Object.assign(a, { min, max });
  }
  accessors.push(a);
  return accessors.length - 1;
}

const gltfMeshes = [];
const nodes = [];
for (const [name, mats, around, keep] of meshes) {
  const pivot = around ? centre(around) : null;
  let tris = mats.flatMap((m) => neutral.groups.get(m) ?? []);
  if (keep) {
    const p = neutral.pos;
    const kept = [];
    for (let i = 0; i < tris.length; i += 3) {
      const c = [0, 1, 2].map((k) => (p[tris[i] * 3 + k] + p[tris[i + 1] * 3 + k] + p[tris[i + 2] * 3 + k]) / 3 - pivot[k]);
      if (keep((Math.atan2(Math.hypot(c[0], c[1]), c[2]) * 180) / Math.PI)) kept.push(tris[i], tris[i + 1], tris[i + 2]);
    }
    tris = kept;
  }
  const remap = new Map();
  const used = [];
  const indices = new Uint32Array(tris.length);
  tris.forEach((v, i) => {
    if (!remap.has(v)) remap.set(v, used.push(v) - 1);
    indices[i] = remap.get(v);
  });
  const pick = (src) => {
    const o = new Float32Array(used.length * 3);
    used.forEach((v, i) => o.set(src.subarray(v * 3, v * 3 + 3), i * 3));
    return o;
  };
  const rest = pick(neutral.pos);
  if (pivot) for (let i = 0; i < rest.length; i++) rest[i] -= pivot[i % 3];
  const position = vec3(rest, used.length, true);
  const normal = vec3(pick(baseNormals), used.length);
  const index = accessors.push({ bufferView: view(indices), componentType: 5125, count: indices.length, type: "SCALAR" }) - 1;
  const targets = names.map((s) => {
    const d = shapes.get(s);
    const p = pick(d.pos);
    const moves = p.some((x) => Math.abs(x) > 1e-6);
    return moves
      ? { POSITION: vec3(p, used.length, true), NORMAL: vec3(pick(d.nrm), used.length) }
      : { POSITION: vec3(null, used.length), NORMAL: vec3(null, used.length) };
  });
  gltfMeshes.push({
    name,
    primitives: [{ attributes: { POSITION: position, NORMAL: normal }, indices: index, targets }],
    weights: names.map(() => 0),
    extras: pivot ? { targetNames: names, pivot } : { targetNames: names },
  });
  nodes.push({ name, mesh: gltfMeshes.length - 1 });
}
for (const a of accessors) {
  if (a.bufferView === undefined && a.type === "VEC3" && !a.min) Object.assign(a, { min: [0, 0, 0], max: [0, 0, 0] });
}

const json = {
  asset: { version: "2.0", generator: "motion-sdk examples/face/ict/build.mjs", copyright: "Copyright (c) 2020 USC Institute for Creative Technologies (MIT)" },
  scene: 0,
  scenes: [{ nodes: nodes.map((_, i) => i) }],
  nodes,
  meshes: gltfMeshes,
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: length }],
};
const bin = Buffer.concat(chunks);
let head = Buffer.from(JSON.stringify(json));
head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 0x20)]);
const body = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + head.length + 8 + body.length, 8);
const chunk = (buf, type) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(buf.length, 0);
  h.writeUInt32LE(type, 4);
  return [h, buf];
};
writeFileSync(out, Buffer.concat([header, ...chunk(head, 0x4e4f534a), ...chunk(body, 0x004e4942)]));
console.log(`${out}: ${count} vertices, ${names.length} shapes, ${(statSync(out).size / 1e6).toFixed(1)} MB`);

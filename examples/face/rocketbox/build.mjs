#!/usr/bin/env node
// Rebuilds `head.glb` and the textures here from the Microsoft Rocketbox
// avatar `Female_Adult_01` (MIT, see LICENSE.md).
//
//   node build.mjs <converted.glb> <Female_Adult_01_facial.fbx> <textures dir>
//
// `converted.glb` is the `_facial` export converted to binary glTF with its
// skin and blend shapes. The conversion keeps the shapes but not their
// names, so the names are read from the source file's blend shape channels
// (same order). This script keeps the 52 ARKit shapes (renamed `jawOpen`,
// `eyeBlinkLeft`, ...) and the tongue shapes, splits the head, the hair
// and lash cards and the body into meshes named `Head`, `Hair` and `Body`,
// and drops vertex colours, the clip and the embedded images. Textures are
// written as JPEG with ffmpeg (on PATH).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [glbPath, sourcePath, texDir] = process.argv.slice(2);
if (!glbPath || !sourcePath || !texDir) {
  console.error("usage: node build.mjs <converted.glb> <source .fbx> <textures dir>");
  process.exit(1);
}

/** Blend shape channel names of the source file, in connection order. */
function channelNames(buf) {
  const big = buf.readUInt32LE(23) >= 7500;
  const node = (off) => {
    const end = Number(big ? buf.readBigUInt64LE(off) : buf.readUInt32LE(off));
    const nprops = Number(big ? buf.readBigUInt64LE(off + 8) : buf.readUInt32LE(off + 4));
    off += big ? 24 : 12;
    const nl = buf[off];
    const name = buf.toString("latin1", off + 1, off + 1 + nl);
    off += 1 + nl;
    if (end === 0) return [null, off];
    const props = [];
    for (let i = 0; i < nprops; i++) {
      const t = String.fromCharCode(buf[off++]);
      const fixed = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 }[t];
      if (t === "L") props.push(buf.readBigInt64LE(off));
      else if (t === "I") props.push(buf.readInt32LE(off));
      if (fixed) off += fixed;
      else if (t === "S" || t === "R") {
        const n = buf.readUInt32LE(off);
        props.push(buf.subarray(off + 4, off + 4 + n));
        off += 4 + n;
      } else if ("fdlib".includes(t)) {
        off += 12 + buf.readUInt32LE(off + 8);
        props.push(null);
      } else throw new Error(`property type ${t}`);
    }
    const children = [];
    while (off < end) {
      const [c, next] = node(off);
      off = next;
      if (!c) break;
      children.push(c);
    }
    return [{ name, props, children }, end];
  };
  const top = [];
  for (let off = 27; off < buf.length; ) {
    const [n, next] = node(off);
    if (!n) break;
    top.push(n);
    off = next;
  }
  const objects = top.find((n) => n.name === "Objects").children;
  const conns = top.find((n) => n.name === "Connections").children;
  const names = new Map();
  const kinds = new Map();
  for (const o of objects.filter((o) => o.name === "Deformer")) {
    const [id, name, cls] = o.props;
    names.set(id, name.toString("latin1").split("\0")[0].replace(/^.*\./, ""));
    kinds.set(id, cls.toString("latin1"));
  }
  const blend = [...kinds].filter(([, k]) => k === "BlendShape").map(([id]) => id);
  if (blend.length !== 1) throw new Error(`expected one blend shape, found ${blend.length}`);
  return conns
    .filter((c) => c.name === "C" && c.props[0].toString() === "OO" && c.props[2] === blend[0])
    .map((c) => c.props[1])
    .filter((id) => kinds.get(id) === "BlendShapeChannel")
    .map((id) => names.get(id));
}

/** Source channel name -> target name to keep, or null to drop. */
function rename(name) {
  const ak = /^AK_\d\d_(\w+)$/.exec(name);
  if (ak) return ak[1][0].toLowerCase() + ak[1].slice(1);
  const tongue = { HB_09_TongueIn: "tongueIn", HB_11_TongueDown: "tongueDown", HB_12_TongueUp: "tongueUp" };
  return tongue[name] ?? null;
}

function readGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString("utf8", 20, 20 + jsonLen));
  const bin = buf.subarray(28 + jsonLen, 28 + jsonLen + buf.readUInt32LE(20 + jsonLen));
  return { json, bin };
}

const src = readGlb(readFileSync(glbPath));
const names = channelNames(readFileSync(sourcePath));
const g = src.json;
const [mesh] = g.meshes;
const targets = mesh.primitives[1].targets.length;
if (names.length !== targets) throw new Error(`${names.length} names for ${targets} targets`);

const chunks = [];
let length = 0;
const views = [];
const accessors = [];
const pad4 = (n) => (n + 3) & ~3;
function copyAccessor(i) {
  const a = g.accessors[i];
  const v = g.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const size = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType] * comps;
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = v.byteStride ?? size;
  const out = Buffer.alloc(a.count * size);
  for (let k = 0; k < a.count; k++) src.bin.copy(out, k * size, start + k * stride, start + k * stride + size);
  views.push({ buffer: 0, byteOffset: length, byteLength: out.length });
  chunks.push(out, Buffer.alloc(pad4(out.length) - out.length));
  length += pad4(out.length);
  const { bufferView: _, byteOffset: __, ...rest } = a;
  accessors.push({ ...rest, bufferView: views.length - 1 });
  return accessors.length - 1;
}
/**
 * A morph target's offsets as normalized 16-bit integers in metres
 * (KHR_mesh_quantization): steps of 0.03 mm, half the bytes of floats.
 */
function quantizedTarget(i) {
  const a = g.accessors[i];
  const v = g.bufferViews[a.bufferView];
  if (a.componentType !== 5126 || a.type !== "VEC3") throw new Error("float VEC3 morph targets expected");
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = v.byteStride ?? 12;
  const out = Buffer.alloc(a.count * 8);
  const lo = [1, 1, 1];
  const hi = [-1, -1, -1];
  for (let k = 0; k < a.count; k++) {
    for (let c = 0; c < 3; c++) {
      const x = src.bin.readFloatLE(start + k * stride + c * 4);
      if (Math.abs(x) >= 1) throw new Error(`morph offset ${x} m does not fit`);
      const q = Math.round(x * 32767);
      out.writeInt16LE(q, k * 8 + c * 2);
      lo[c] = Math.min(lo[c], q / 32767);
      hi[c] = Math.max(hi[c], q / 32767);
    }
  }
  views.push({ buffer: 0, byteOffset: length, byteLength: out.length, byteStride: 8 });
  chunks.push(out);
  length += out.length;
  accessors.push({ bufferView: views.length - 1, componentType: 5122, normalized: true, count: a.count, type: "VEC3", min: lo, max: hi });
  return accessors.length - 1;
}

/** True when a morph target moves no vertex of this primitive. */
function still(i) {
  const a = g.accessors[i];
  return a.max.every((x) => Math.abs(x) < 1e-6) && a.min.every((x) => Math.abs(x) < 1e-6);
}

const keep = names.map((n, i) => [rename(n), i]).filter(([n]) => n);
function primitive(p, withTargets) {
  const attributes = {};
  for (const k of ["POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"]) {
    attributes[k] = copyAccessor(p.attributes[k]);
  }
  const out = { attributes, indices: copyAccessor(p.indices), mode: 4 };
  if (!withTargets) return [out, []];
  const used = keep.filter(([, i]) => !still(p.targets[i].POSITION));
  out.targets = used.map(([, i]) => ({ POSITION: quantizedTarget(p.targets[i].POSITION) }));
  return [out, used.map(([n]) => n)];
}

const meshNode = g.nodes.findIndex((n) => n.mesh === 0);
const parts = [
  ["Head", 1, true],
  ["Hair", 2, true],
  ["Body", 0, false],
];
const meshes = parts.map(([name, pi, withTargets]) => {
  const [prim, targetNames] = primitive(mesh.primitives[pi], withTargets);
  const m = { name, primitives: [prim] };
  if (targetNames.length) {
    m.weights = targetNames.map(() => 0);
    m.extras = { targetNames };
  }
  return m;
});
const skin = g.skins[0];
const nodes = g.nodes.map((n) => {
  const { mesh: _, skin: __, ...rest } = n;
  return rest;
});
const first = nodes.length;
nodes[meshNode] = { ...nodes[meshNode], name: "Head", mesh: 0, skin: 0 };
nodes.push(
  { ...nodes[meshNode], name: "Hair", mesh: 1, skin: 0 },
  { ...nodes[meshNode], name: "Body", mesh: 2, skin: 0 },
);
const parent = nodes.findIndex((n) => n.children?.includes(meshNode));
nodes[parent].children.push(first, first + 1);
const out = {
  asset: { version: "2.0", generator: "motion-sdk examples/face/rocketbox/build.mjs" },
  extensionsUsed: ["KHR_mesh_quantization"],
  extensionsRequired: ["KHR_mesh_quantization"],
  scene: 0,
  scenes: [{ nodes: g.scenes[0].nodes }],
  nodes,
  meshes,
  skins: [{ joints: skin.joints, inverseBindMatrices: copyAccessor(skin.inverseBindMatrices) }],
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: length }],
};
let json = Buffer.from(JSON.stringify(out));
json = Buffer.concat([json, Buffer.alloc(pad4(json.length) - json.length, 0x20)]);
const bin = Buffer.concat(chunks);
const header = Buffer.alloc(12);
header.write("glTF", 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
const chunk = (b, type) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(b.length, 0);
  h.write(type, 4);
  return Buffer.concat([h, b]);
};
writeFileSync(join(here, "head.glb"), Buffer.concat([header, chunk(json, "JSON"), chunk(bin, "BIN\0")]));
console.log(`head.glb: ${meshes.map((m) => `${m.name} ${m.extras?.targetNames.length ?? 0} targets`).join(", ")}`);

// Roughness from the specular map: glossy where it is bright. Packed as the
// green channel of a metallic-roughness map (blue, metalness, stays 0).
const ff = (input, filter, output) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(texDir, input), "-vf", filter, "-q:v", "3", join(here, output)]);
// The eyeball island is a disc near the bottom left of the atlas; the teeth,
// gums and tongue fill the corner left of it.
const eyeDisc = "lt(hypot(X/W-0.258,Y/H-0.918),0.075)";
const mouth = `lt(X/W,0.22)*gt(Y/H,0.6)*not(${eyeDisc})`;
// The renderer has no ambient occlusion, so the inside of the mouth is
// darkened in the colour map: half for the gums and tongue, less for teeth.
const bright = "gt(r(X,Y)+g(X,Y)+b(X,Y),450)";
const cavity = `if(${mouth},if(${bright},0.78,0.5),1)`;
ff(
  "f001_head_color.tga",
  `scale=2048:-1,format=rgb24,geq=r='r(X,Y)*${cavity}':g='g(X,Y)*${cavity}':b='b(X,Y)*${cavity}'`,
  "head_color.jpg",
);
ff("f001_head_normal.tga", "scale=1024:-1", "head_normal.jpg");
// The eye is wet so it catches the key light. The mouth is nearly matte
// and the teeth only a little glossy: with nothing occluding the inside of
// the mouth, the rim lights behind the head would glint off the tongue.
const skinRough = "clip(0.82*255-1.6*lum(X,Y),0.3*255,255)";
const teeth = "gt(lum(X,Y),110)";
ff(
  "f001_head_specular.tga",
  `scale=1024:-1,format=gray,geq=lum='if(${eyeDisc},0.08*255,if(${mouth},if(${teeth},0.6*255,0.92*255),${skinRough}))',format=rgb24,geq=r=0:g='g(X,Y)':b=0`,
  "head_roughness.jpg",
);
ff("f001_body_color.tga", "scale=1024:-1", "body_color.jpg");
ff("f001_body_normal.tga", "scale=1024:-1", "body_normal.jpg");
ff("f001_opacity_color.tga", "scale=1024:-1,format=rgb24", "hair_color.jpg");
ff("f001_opacity_color.tga", "scale=1024:-1,format=rgba,alphaextract", "hair_alpha.jpg");

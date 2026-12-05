import type { Mesh } from "./mesh.ts";
import { bounds } from "./mesh.ts";
import type { V3 } from "./vec.ts";

export interface GlbPart {
  /** The glTF mesh and node name: scene nodes pick it with `model.mesh`. */
  name: string;
  mesh: Mesh;
  /**
   * Morph targets (Blender shape keys): the whole mesh in another shape, with the same vertices
   * in the same order. Written as offsets from `mesh` with their names in `extras.targetNames`,
   * the names `model.morph` and `Player.setMorphWeights` take.
   */
  targets?: GlbTarget[];
  /** Resting weight of each target, in order (default 0). */
  weights?: number[];
  /**
   * Bind this part to `GlbOptions.skeleton`: four joint indices and four weights per vertex
   * (`skinWeights` computes them). glTF ignores a skinned mesh's node transform, so a quantized
   * skinned part gets its own skin with the dequantization folded into its inverse bind matrices.
   */
  skin?: GlbSkin;
}

export interface GlbSkin {
  /** Four indices into `GlbOptions.skeleton` per vertex. */
  joints: Uint8Array | Uint16Array;
  /** Four weights per vertex, summing to 1. */
  weights: Float32Array;
}

/** A joint of a skeleton, in its rest pose: an offset from its parent with no rotation. */
export interface GlbJoint {
  name: string;
  /** Parent joint name (omit for the root). Parents come before their children. */
  parent?: string;
  /** Offset from the parent joint (or the model origin for the root), in rest pose. */
  offset: V3;
}

/** Keys for one joint: one value per clip key time. Rotations are quaternions `[x, y, z, w]` (`quat` makes them). */
export interface GlbJointKeys {
  rotation?: [number, number, number, number][];
  translation?: V3[];
  scale?: V3[];
}

export interface GlbTarget {
  name: string;
  /** Vertex positions of the target shape (`x, y, z` per vertex, like `Mesh.positions`). */
  positions: Float32Array;
  /** Its normals; offsets are left out when omitted, so lighting keeps the base shape's. */
  normals?: Float32Array;
}

/**
 * A clip that keys morph target weights and skeleton joints: `model.animation` plays it like
 * any glTF clip (and crossfades or layers it with `fade` and `layers`).
 */
export interface GlbClip {
  name: string;
  /** Key times in seconds, shared by every part in `weights` and every joint in `joints`. */
  times: number[];
  /** Per part name: one weight array per key, a weight per target. */
  weights?: Record<string, number[][]>;
  /** Per joint name of `GlbOptions.skeleton`: its rotation, translation or scale keys. */
  joints?: Record<string, GlbJointKeys>;
  /** Default `"LINEAR"`. */
  interpolation?: "LINEAR" | "STEP";
}

export interface GlbOptions {
  /**
   * Store positions as 16-bit and normals as 8-bit integers
   * (KHR_mesh_quantization, which Blender and three.js read): about half the
   * bytes at sub-millimetre precision. Default true.
   */
  quantize?: boolean;
  /** Clips that animate the parts' morph target weights and the skeleton's joints. */
  clips?: GlbClip[];
  /** Joints that skinned parts (`GlbPart.skin`) bend with, root first. Written as a glTF skin. */
  skeleton?: GlbJoint[];
}

/** Quaternion `[x, y, z, w]` from XYZ Euler degrees (the scene's `rotation` convention). */
export function quat(r: V3): [number, number, number, number] {
  const d = Math.PI / 360;
  const [cx, sx] = [Math.cos(r[0] * d), Math.sin(r[0] * d)];
  const [cy, sy] = [Math.cos(r[1] * d), Math.sin(r[1] * d)];
  const [cz, sz] = [Math.cos(r[2] * d), Math.sin(r[2] * d)];
  // q = qz * qy * qx: X applied first.
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}

/** Rest-pose position of every joint in model space. */
export function jointPositions(skeleton: GlbJoint[]): V3[] {
  const at: V3[] = [];
  skeleton.forEach((j, i) => {
    const p = j.parent === undefined ? -1 : skeleton.findIndex((k) => k.name === j.parent);
    if (j.parent !== undefined && (p < 0 || p >= i)) throw new Error(`joint ${j.name}: parent ${j.parent} must come before it`);
    const base: V3 = p < 0 ? [0, 0, 0] : at[p];
    at.push([base[0] + j.offset[0], base[1] + j.offset[1], base[2] + j.offset[2]]);
  });
  return at;
}

/**
 * Automatic skin weights, like Blender's "with automatic weights" but by distance: each vertex
 * follows the `bones` (joint names; a bone runs from its joint to its first child joint, like
 * a Blender bone from head to tail, or is a point) nearest to it, blended over `blend` metres. Returns `GlbPart.skin`.
 */
export function skinWeights(mesh: Mesh, skeleton: GlbJoint[], bones: string[], blend = 0.06): GlbSkin {
  const at = jointPositions(skeleton);
  const idx = bones.map((b) => {
    const i = skeleton.findIndex((j) => j.name === b);
    if (i < 0) throw new Error(`skinWeights: no joint ${b}`);
    return i;
  });
  const segs = idx.map((i) => {
    const child = skeleton.findIndex((c) => c.parent === skeleton[i].name);
    return [at[i], child < 0 ? at[i] : at[child]] as [V3, V3];
  });
  const n = mesh.positions.length / 3;
  const joints = new Uint8Array(n * 4);
  const weights = new Float32Array(n * 4);
  const d = new Float64Array(idx.length);
  for (let v = 0; v < n; v++) {
    const p: V3 = [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]];
    segs.forEach(([a, b], k) => {
      const ab: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2)) : 0;
      d[k] = Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t, p[2] - a[2] - ab[2] * t);
    });
    const order = [...d.keys()].sort((x, y) => d[x] - d[y]).slice(0, 4);
    const near = d[order[0]];
    const w = order.map((k) => Math.exp(-Math.max(0, d[k] - near) / Math.max(1e-4, blend) * 3));
    const sum = w.reduce((s1, x) => s1 + x, 0);
    order.forEach((k, c) => {
      joints[v * 4 + c] = idx[k];
      weights[v * 4 + c] = w[c] / sum;
    });
  }
  return { joints, weights };
}

const pad4 = (n: number): number => (n + 3) & ~3;
/** Joint nodes follow the part nodes. */
const nodesBeforeJoints = (parts: GlbPart[]): number => parts.length;

/** Write binary glTF 2.0 (`.glb`) from meshes: the format the engine's `model` geometry and Blender both read. */
export function toGlb(parts: GlbPart[], o: GlbOptions = {}): Uint8Array {
  const quant = o.quantize ?? true;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const views: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const push = (data: Uint8Array, target?: number, stride?: number): number => {
    const start = pad4(offset);
    if (start > offset) chunks.push(new Uint8Array(start - offset));
    chunks.push(data);
    offset = start + data.byteLength;
    views.push({ buffer: 0, byteOffset: start, byteLength: data.byteLength, ...(stride ? { byteStride: stride } : {}), ...(target ? { target } : {}) });
    return views.length - 1;
  };
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  const skeleton = o.skeleton ?? [];
  const jointAt = jointPositions(skeleton);
  const jointBase = nodesBeforeJoints(parts);
  const skinOf: { center: number[]; half: number[] }[] = [];
  for (const { name, mesh, skin } of parts) {
    const count = mesh.positions.length / 3;
    const b = bounds(mesh);
    const half = b.size.map((s) => Math.max(s / 2, 1e-6));
    const attributes: Record<string, number> = {};
    const node: Record<string, unknown> = { name, mesh: meshes.length };
    if (skin) {
      if (!skeleton.length) throw new Error(`part ${name} has a skin but there is no skeleton`);
      if (skin.joints.length !== count * 4 || skin.weights.length !== count * 4) throw new Error(`part ${name}: skin needs 4 joints and 4 weights per vertex`);
      node.skin = skinOf.length;
      skinOf.push(quant ? { center: b.center, half } : { center: [0, 0, 0], half: [1, 1, 1] });
    }
    if (quant) {
      const pos = new Int16Array(count * 4);
      for (let i = 0; i < count; i++)
        for (let c = 0; c < 3; c++) pos[i * 4 + c] = Math.round(Math.max(-1, Math.min(1, (mesh.positions[i * 3 + c] - b.center[c]) / half[c])) * 32767);
      const nor = new Int8Array(count * 4);
      for (let i = 0; i < count * 3; i += 3)
        for (let c = 0; c < 3; c++) nor[(i / 3) * 4 + c] = Math.round(Math.max(-1, Math.min(1, mesh.normals[i + c])) * 127);
      attributes.POSITION = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(pos.buffer), 34962, 8), componentType: 5122, normalized: true, count, type: "VEC3", min: [-1, -1, -1], max: [1, 1, 1] });
      attributes.NORMAL = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(nor.buffer), 34962, 4), componentType: 5120, normalized: true, count, type: "VEC3" });
      if (!skin) {
        node.translation = b.center;
        node.scale = half;
      }
    } else {
      attributes.POSITION = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength), 34962), componentType: 5126, count, type: "VEC3", min: b.min, max: b.max });
      attributes.NORMAL = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength), 34962), componentType: 5126, count, type: "VEC3" });
    }
    if (skin) {
      const j = new Uint8Array(skin.joints);
      if (skin.joints.some((x) => x >= skeleton.length)) throw new Error(`part ${name}: skin joint index past the skeleton`);
      attributes.JOINTS_0 = accessors.length;
      accessors.push({ bufferView: push(j, 34962), componentType: 5121, count, type: "VEC4" });
      attributes.WEIGHTS_0 = accessors.length;
      if (quant) {
        // Normalized bytes; each vertex's four still sum to exactly 255.
        const w = new Uint8Array(count * 4);
        for (let v = 0; v < count; v++) {
          let sum = 0;
          let big = 0;
          for (let c = 0; c < 4; c++) {
            w[v * 4 + c] = Math.round(skin.weights[v * 4 + c] * 255);
            sum += w[v * 4 + c];
            if (skin.weights[v * 4 + c] > skin.weights[v * 4 + big]) big = c;
          }
          w[v * 4 + big] += 255 - sum;
        }
        accessors.push({ bufferView: push(w, 34962), componentType: 5121, normalized: true, count, type: "VEC4" });
      } else {
        const w = new Float32Array(skin.weights);
        accessors.push({ bufferView: push(new Uint8Array(w.buffer), 34962), componentType: 5126, count, type: "VEC4" });
      }
    }
    if (mesh.uvs.some((x) => x !== 0)) {
      attributes.TEXCOORD_0 = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.byteLength), 34962), componentType: 5126, count, type: "VEC2" });
    }
    const wide = count > 65535;
    const idx = wide ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices);
    const indices = accessors.length;
    accessors.push({ bufferView: push(new Uint8Array(idx.buffer), 34963), componentType: wide ? 5125 : 5123, count: idx.length, type: "SCALAR" });
    const primitive: Record<string, unknown> = { attributes, indices, mode: 4 };
    const mesh_: Record<string, unknown> = { name, primitives: [primitive] };
    const targets = parts[meshes.length].targets ?? [];
    if (targets.length) {
      // Offsets live in the same space as POSITION: divided by the quantization scale.
      const scale = quant ? half : [1, 1, 1];
      primitive.targets = targets.map((t) => {
        if (t.positions.length !== count * 3) throw new Error(`morph target ${t.name} of ${name} has ${t.positions.length / 3} vertices, not ${count}`);
        const d = new Float32Array(count * 3);
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < count * 3; i++) {
          const v = (t.positions[i] - mesh.positions[i]) / scale[i % 3];
          d[i] = v;
          lo[i % 3] = Math.min(lo[i % 3], v);
          hi[i % 3] = Math.max(hi[i % 3], v);
        }
        const out: Record<string, number> = { POSITION: accessors.length };
        accessors.push({ bufferView: push(new Uint8Array(d.buffer), 34962), componentType: 5126, count, type: "VEC3", min: lo, max: hi });
        if (t.normals) {
          const n = new Float32Array(count * 3);
          for (let i = 0; i < count * 3; i++) n[i] = t.normals[i] - mesh.normals[i];
          out.NORMAL = accessors.length;
          accessors.push({ bufferView: push(new Uint8Array(n.buffer), 34962), componentType: 5126, count, type: "VEC3" });
        }
        return out;
      });
      mesh_.weights = targets.map((_, k) => parts[meshes.length].weights?.[k] ?? 0);
      mesh_.extras = { targetNames: targets.map((t) => t.name) };
    }
    meshes.push(mesh_);
    nodes.push(node);
  }
  const animations = (o.clips ?? []).map((clip) => {
    const samplers: Record<string, unknown>[] = [];
    const channels: Record<string, unknown>[] = [];
    const input = accessors.length;
    accessors.push({ bufferView: push(new Uint8Array(new Float32Array(clip.times).buffer)), componentType: 5126, count: clip.times.length, type: "SCALAR", min: [Math.min(...clip.times)], max: [Math.max(...clip.times)] });
    for (const [joint, keys] of Object.entries(clip.joints ?? {})) {
      const j = skeleton.findIndex((k) => k.name === joint);
      if (j < 0) throw new Error(`clip ${clip.name}: no joint ${joint}`);
      for (const path of ["translation", "rotation", "scale"] as const) {
        const values = keys[path];
        if (!values) continue;
        if (values.length !== clip.times.length) throw new Error(`clip ${clip.name}: ${joint} ${path} needs ${clip.times.length} keys`);
        const output = accessors.length;
        accessors.push({ bufferView: push(new Uint8Array(new Float32Array(values.flat()).buffer)), componentType: 5126, count: values.length, type: path === "rotation" ? "VEC4" : "VEC3" });
        channels.push({ sampler: samplers.length, target: { node: jointBase + j, path } });
        samplers.push({ input, output, interpolation: clip.interpolation ?? "LINEAR" });
      }
    }
    for (const [part, keys] of Object.entries(clip.weights ?? {})) {
      const node = parts.findIndex((p) => p.name === part);
      const n = parts[node]?.targets?.length ?? 0;
      if (node < 0 || !n) throw new Error(`clip ${clip.name}: ${part} is not a part with morph targets`);
      if (keys.length !== clip.times.length || keys.some((k) => k.length !== n)) throw new Error(`clip ${clip.name}: ${part} needs ${clip.times.length} keys of ${n} weights`);
      const output = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(new Float32Array(keys.flat()).buffer)), componentType: 5126, count: keys.length * n, type: "SCALAR" });
      channels.push({ sampler: samplers.length, target: { node, path: "weights" } });
      samplers.push({ input, output, interpolation: clip.interpolation ?? "LINEAR" });
    }
    return { name: clip.name, samplers, channels };
  });
  for (const j of skeleton) {
    const children = skeleton.flatMap((c, ci) => (c.parent === j.name ? [jointBase + ci] : []));
    nodes.push({ name: j.name, translation: j.offset, ...(children.length ? { children } : {}) });
  }
  // Rest joints have no rotation, so each inverse bind matrix is a translation, times the
  // part's dequantization (scale by `half`, then move to `center`).
  const skins = skinOf.map(({ center: c, half: h }) => {
    const ibm = new Float32Array(skeleton.length * 16);
    jointAt.forEach((t, i) => ibm.set([h[0], 0, 0, 0, 0, h[1], 0, 0, 0, 0, h[2], 0, c[0] - t[0], c[1] - t[1], c[2] - t[2], 1], i * 16));
    const inverseBindMatrices = accessors.length;
    accessors.push({ bufferView: push(new Uint8Array(ibm.buffer)), componentType: 5126, count: skeleton.length, type: "MAT4" });
    return { joints: skeleton.map((_, i) => jointBase + i), inverseBindMatrices, skeleton: jointBase };
  });
  const bin = new Uint8Array(pad4(offset));
  let at = 0;
  for (const c of chunks) {
    bin.set(c, at);
    at += c.byteLength;
  }
  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "motion-sdk model" },
    scene: 0,
    scenes: [{ nodes: [...parts.map((_, i) => i), ...skeleton.flatMap((j, i) => (j.parent === undefined ? [jointBase + i] : []))] }],
    nodes,
    meshes,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bin.byteLength }],
  };
  if (skins.length) json.skins = skins;
  if (animations.length) json.animations = animations;
  if (quant) {
    json.extensionsUsed = ["KHR_mesh_quantization"];
    json.extensionsRequired = ["KHR_mesh_quantization"];
  }
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(text.byteLength);
  const total = 12 + 8 + jsonLen + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLen);
  const o2 = 20 + jsonLen;
  dv.setUint32(o2, bin.byteLength, true);
  dv.setUint32(o2 + 4, 0x004e4942, true);
  out.set(bin, o2 + 8);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 without Buffer/btoa so it runs in Node, browsers and workers alike. */
export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return s;
}

/** `data:model/gltf-binary;base64,...`: the `model.src` the engine loads without any file. */
export const glbDataUri = (bytes: Uint8Array): string => `data:model/gltf-binary;base64,${base64(bytes)}`;

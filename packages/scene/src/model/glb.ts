import type { Mesh } from "./mesh.ts";
import { bounds } from "./mesh.ts";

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
}

export interface GlbTarget {
  name: string;
  /** Vertex positions of the target shape (`x, y, z` per vertex, like `Mesh.positions`). */
  positions: Float32Array;
  /** Its normals; offsets are left out when omitted, so lighting keeps the base shape's. */
  normals?: Float32Array;
}

/** A clip that keys morph target weights: `model.animation` plays it like any glTF clip. */
export interface GlbClip {
  name: string;
  /** Key times in seconds, shared by every part in `weights`. */
  times: number[];
  /** Per part name: one weight array per key, a weight per target. */
  weights: Record<string, number[][]>;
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
  /** Clips that animate the parts' morph target weights. */
  clips?: GlbClip[];
}

const pad4 = (n: number): number => (n + 3) & ~3;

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
  for (const { name, mesh } of parts) {
    const count = mesh.positions.length / 3;
    const b = bounds(mesh);
    const half = b.size.map((s) => Math.max(s / 2, 1e-6));
    const attributes: Record<string, number> = {};
    const node: Record<string, unknown> = { name, mesh: meshes.length };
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
      node.translation = b.center;
      node.scale = half;
    } else {
      attributes.POSITION = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength), 34962), componentType: 5126, count, type: "VEC3", min: b.min, max: b.max });
      attributes.NORMAL = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength), 34962), componentType: 5126, count, type: "VEC3" });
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
    for (const [part, keys] of Object.entries(clip.weights)) {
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
  const bin = new Uint8Array(pad4(offset));
  let at = 0;
  for (const c of chunks) {
    bin.set(c, at);
    at += c.byteLength;
  }
  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "motion-sdk model" },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bin.byteLength }],
  };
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

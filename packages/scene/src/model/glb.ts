import type { Mesh } from "./mesh.ts";
import { bounds } from "./mesh.ts";

export interface GlbPart {
  /** The glTF mesh and node name: scene nodes pick it with `model.mesh`. */
  name: string;
  mesh: Mesh;
}

export interface GlbOptions {
  /**
   * Store positions as 16-bit and normals as 8-bit integers
   * (KHR_mesh_quantization, which Blender and three.js read): about half the
   * bytes at sub-millimetre precision. Default true.
   */
  quantize?: boolean;
}

const pad4 = (n: number): number => (n + 3) & ~3;

/** Write binary glTF 2.0 (`.glb`) from meshes: the format the engine's `model` geometry and Blender both read. */
export function toGlb(parts: GlbPart[], o: GlbOptions = {}): Uint8Array {
  const quant = o.quantize ?? true;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const views: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const push = (data: Uint8Array, target: number, stride?: number): number => {
    const start = pad4(offset);
    if (start > offset) chunks.push(new Uint8Array(start - offset));
    chunks.push(data);
    offset = start + data.byteLength;
    views.push({ buffer: 0, byteOffset: start, byteLength: data.byteLength, ...(stride ? { byteStride: stride } : {}), target });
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
    meshes.push({ name, primitives: [{ attributes, indices, mode: 4 }] });
    nodes.push(node);
  }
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

#!/usr/bin/env node
/**
 * Build-time glTF 2.0 (.glb) optimizer:
 *   1. Applies `KHR_mesh_quantization` (normalized i16 POSITION with node
 *      scale/translation dequantization, normalized i8 VEC4 NORMAL, normalized
 *      u16 TEXCOORD_0) while preserving skins, JOINTS_0/WEIGHTS_0, and clips.
 *   2. Applies `EXT_meshopt_compression` (`ATTRIBUTES` + `TRIANGLES`, with
 *      `OCTAHEDRAL` filter on quantized normals) using official `meshoptimizer`
 *      (MIT license).
 *
 * Usage:
 *   node scripts/optimize-glb.mjs <in.glb> <out.glb> [--no-quantize] [--no-meshopt] [--json]
 *
 * Requires `meshoptimizer` resolvable via NODE_PATH or local node_modules
 * (installable offline via `npm --prefix /tmp/meshopt-ref install meshoptimizer`).
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

async function loadMeshopt() {
  const candidates = [
    "meshoptimizer",
    "/tmp/meshopt-ref/node_modules/meshoptimizer/index.js",
  ];
  for (const c of candidates) {
    try {
      const mod = c.startsWith("/") ? await import(pathToFileURL(c).href) : await import(c);
      const enc = mod.MeshoptEncoder ?? mod.default?.MeshoptEncoder;
      if (enc) {
        await enc.ready;
        return enc;
      }
    } catch {
      // try next candidate
    }
  }
  const req = createRequire(import.meta.url);
  try {
    const mod = req("meshoptimizer");
    await mod.MeshoptEncoder.ready;
    return mod.MeshoptEncoder;
  } catch {
    throw new Error(
      "Cannot find `meshoptimizer` (MIT). Install locally or set NODE_PATH (e.g. npm --prefix /tmp/meshopt-ref install meshoptimizer).",
    );
  }
}

function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("Not a GLB file");
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error("Missing JSON chunk");
  const doc = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  let bin = Buffer.alloc(0);
  const binOff = 20 + jsonLen;
  if (binOff + 8 <= buf.length && buf.readUInt32LE(binOff + 4) === 0x004e4942) {
    const binLen = buf.readUInt32LE(binOff);
    bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  }
  return { doc, bin };
}

function writeGlb(doc, bin) {
  let jsonBuf = Buffer.from(JSON.stringify(doc), "utf8");
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  let binBuf = Buffer.isBuffer(bin) ? bin : Buffer.from(bin);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  if (binPad) binBuf = Buffer.concat([binBuf, Buffer.alloc(binPad, 0x00)]);

  const total = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);
  const binHdr = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, binHdr);
  out.writeUInt32LE(0x004e4942, binHdr + 4);
  binBuf.copy(out, binHdr + 8);
  return out;
}

const COMP_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessorFloats(doc, bin, ai) {
  const a = doc.accessors[ai];
  const n = TYPE_N[a.type];
  const sz = COMP_SIZE[a.componentType];
  const count = a.count;
  const out = new Float32Array(count * n);
  if (a.bufferView === undefined) return { values: out, n, count };
  const v = doc.bufferViews[a.bufferView];
  const base = (v.byteOffset || 0) + (a.byteOffset || 0);
  const stride = v.byteStride || sz * n;
  const norm = Boolean(a.normalized);
  for (let e = 0; e < count; e++) {
    for (let c = 0; c < n; c++) {
      const o = base + e * stride + c * sz;
      let val = 0;
      let div = 1;
      switch (a.componentType) {
        case 5120:
          val = bin.readInt8(o);
          div = 127;
          break;
        case 5121:
          val = bin.readUInt8(o);
          div = 255;
          break;
        case 5122:
          val = bin.readInt16LE(o);
          div = 32767;
          break;
        case 5123:
          val = bin.readUInt16LE(o);
          div = 65535;
          break;
        case 5125:
          val = bin.readUInt32LE(o);
          break;
        default:
          val = bin.readFloatLE(o);
          break;
      }
      out[e * n + c] = norm ? Math.max(-1, val / div) : val;
    }
  }
  return { values: out, n, count };
}

function readRawAccessorBytes(doc, bin, ai) {
  const a = doc.accessors[ai];
  const n = TYPE_N[a.type];
  const sz = COMP_SIZE[a.componentType];
  const elemBytes = n * sz;
  const count = a.count;
  const out = Buffer.alloc(count * elemBytes);
  if (a.bufferView === undefined) return { bytes: out, elemBytes, count };
  const v = doc.bufferViews[a.bufferView];
  const base = (v.byteOffset || 0) + (a.byteOffset || 0);
  const stride = v.byteStride || elemBytes;
  for (let e = 0; e < count; e++) {
    bin.copy(out, e * elemBytes, base + e * stride, base + e * stride + elemBytes);
  }
  return { bytes: out, elemBytes, count };
}

function pad4(buf) {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function addExt(doc, name, required = false) {
  doc.extensionsUsed = doc.extensionsUsed || [];
  if (!doc.extensionsUsed.includes(name)) doc.extensionsUsed.push(name);
  if (required) {
    doc.extensionsRequired = doc.extensionsRequired || [];
    if (!doc.extensionsRequired.includes(name)) doc.extensionsRequired.push(name);
  }
}

function optimizeGlb(inBuf, opts, MeshoptEncoder) {
  const { doc: srcDoc, bin: srcBin } = parseGlb(inBuf);
  const doc = structuredClone(srcDoc);

  // Track accessor roles (only quantize static/non-skinned POSITION unless safe;
  // for skinned meshes we still quantize NORMAL/TEXCOORD_0 and keep POSITION
  // in f32 or unskinned node-scaled i16 so inverseBindMatrices stay exact!).
  const skinnedMeshes = new Set();
  for (const node of doc.nodes || []) {
    if (node.mesh !== undefined && node.skin !== undefined) {
      skinnedMeshes.add(node.mesh);
    }
  }

  const posAccessors = new Map(); // ai -> { meshIdx }
  const normAccessors = new Set();
  const uvAccessors = new Set();
  const triIndexAccessors = new Set();

  (doc.meshes || []).forEach((m, mi) => {
    for (const p of m.primitives || []) {
      const attrs = p.attributes || {};
      if (attrs.POSITION !== undefined && !skinnedMeshes.has(mi)) {
        posAccessors.set(attrs.POSITION, mi);
      }
      if (attrs.NORMAL !== undefined) normAccessors.add(attrs.NORMAL);
      if (attrs.TEXCOORD_0 !== undefined) uvAccessors.add(attrs.TEXCOORD_0);
      if (p.indices !== undefined && (p.mode === undefined || p.mode === 4)) {
        triIndexAccessors.add(p.indices);
      }
    }
  });

  // Compute per-mesh position quantization (shared scale/offset across primitives of a mesh)
  const meshQuant = new Map();
  if (opts.quantize) {
    (doc.meshes || []).forEach((m, mi) => {
      if (skinnedMeshes.has(mi)) return;
      let min = [Infinity, Infinity, Infinity];
      let max = [-Infinity, -Infinity, -Infinity];
      let hasPos = false;
      for (const p of m.primitives || []) {
        const pi = p.attributes?.POSITION;
        if (pi === undefined) continue;
        hasPos = true;
        const { values, count } = readAccessorFloats(srcDoc, srcBin, pi);
        for (let i = 0; i < count; i++) {
          for (let k = 0; k < 3; k++) {
            const v = values[i * 3 + k];
            if (v < min[k]) min[k] = v;
            if (v > max[k]) max[k] = v;
          }
        }
      }
      if (!hasPos) return;
      const center = [0, 1, 2].map((k) => (min[k] + max[k]) * 0.5);
      const half = Math.max(
        (max[0] - min[0]) * 0.5,
        (max[1] - min[1]) * 0.5,
        (max[2] - min[2]) * 0.5,
        1e-5,
      );
      meshQuant.set(mi, { center, scale: half });
    });

    // Apply dequantization transform onto every node referencing a quantized mesh
    for (const node of doc.nodes || []) {
      if (node.mesh === undefined || !meshQuant.has(node.mesh)) continue;
      const q = meshQuant.get(node.mesh);
      const t = node.translation ? [...node.translation] : [0, 0, 0];
      const s = node.scale ? [...node.scale] : [1, 1, 1];
      if (!node.matrix && !node.rotation) {
        node.translation = [
          t[0] + q.center[0] * s[0],
          t[1] + q.center[1] * s[1],
          t[2] + q.center[2] * s[2],
        ];
        node.scale = [s[0] * q.scale, s[1] * q.scale, s[2] * q.scale];
      } else {
        // Keep exact f32 positions if node has matrix/rotation to avoid TRS composition drift
        meshQuant.delete(node.mesh);
      }
    }
  }

  // Rebuild bufferViews cleanly (one per accessor, plus preserved image bufferViews)
  const newViews = [];
  const binChunks = [];
  const fallbackChunksLen = { total: 0 };
  let binLen = 0;

  function appendBin(buf) {
    const padded = pad4(buf);
    const off = binLen;
    binChunks.push(padded);
    binLen += padded.length;
    return { off, len: buf.length };
  }

  let usedQuant = false;
  let usedMeshopt = false;

  // Preserve image bufferViews unchanged
  const imageViewMap = new Map();
  for (const img of doc.images || []) {
    if (img.bufferView === undefined) continue;
    if (!imageViewMap.has(img.bufferView)) {
      const ov = srcDoc.bufferViews[img.bufferView];
      const raw = srcBin.subarray(ov.byteOffset || 0, (ov.byteOffset || 0) + ov.byteLength);
      const { off, len } = appendBin(raw);
      imageViewMap.set(img.bufferView, newViews.length);
      newViews.push({ buffer: 0, byteOffset: off, byteLength: len });
    }
    img.bufferView = imageViewMap.get(img.bufferView);
  }

  // Track which accessors are geometry vertex attributes vs triangles vs generic
  const attrAccessors = new Set();
  for (const m of doc.meshes || []) {
    for (const p of m.primitives || []) {
      for (const ai of Object.values(p.attributes || {})) attrAccessors.add(ai);
    }
  }

  for (let ai = 0; ai < (doc.accessors || []).length; ai++) {
    const a = doc.accessors[ai];
    let rawBytes;
    let normFloats4 = null;
    let stride;
    let count = a.count;
    let filter = "NONE";
    let mode = null;

    if (opts.quantize && posAccessors.has(ai) && meshQuant.has(posAccessors.get(ai))) {
      // KHR_mesh_quantization: VEC3 normalized i16 padded to 8-byte stride (4 x i16)
      const q = meshQuant.get(posAccessors.get(ai));
      const { values } = readAccessorFloats(srcDoc, srcBin, ai);
      stride = 8; // 4-byte aligned for EXT_meshopt_compression
      rawBytes = Buffer.alloc(count * stride);
      let mn = [Infinity, Infinity, Infinity];
      let mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 3; k++) {
          const n = Math.max(-1, Math.min(1, (values[i * 3 + k] - q.center[k]) / q.scale));
          const qv = Math.max(-32767, Math.min(32767, Math.round(n * 32767)));
          rawBytes.writeInt16LE(qv, i * 8 + k * 2);
          if (qv < mn[k]) mn[k] = qv;
          if (qv > mx[k]) mx[k] = qv;
        }
        rawBytes.writeInt16LE(0, i * 8 + 6);
      }
      a.componentType = 5122; // SHORT
      a.normalized = true;
      a.min = mn;
      a.max = mx;
      usedQuant = true;
      mode = "ATTRIBUTES";
    } else if (opts.quantize && normAccessors.has(ai)) {
      // KHR_mesh_quantization: VEC3 normalized i8 padded to 4-byte stride (4 x i8)
      const { values } = readAccessorFloats(srcDoc, srcBin, ai);
      stride = 4;
      rawBytes = Buffer.alloc(count * 4);
      normFloats4 = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const x = values[i * 3 + 0];
        const y = values[i * 3 + 1];
        const z = values[i * 3 + 2];
        const l = Math.hypot(x, y, z) || 1;
        const nx = x / l;
        const ny = y / l;
        const nz = z / l;
        normFloats4[i * 4 + 0] = nx;
        normFloats4[i * 4 + 1] = ny;
        normFloats4[i * 4 + 2] = nz;
        normFloats4[i * 4 + 3] = 0;
        rawBytes.writeInt8(Math.max(-127, Math.min(127, Math.round(nx * 127))), i * 4 + 0);
        rawBytes.writeInt8(Math.max(-127, Math.min(127, Math.round(ny * 127))), i * 4 + 1);
        rawBytes.writeInt8(Math.max(-127, Math.min(127, Math.round(nz * 127))), i * 4 + 2);
        rawBytes.writeInt8(0, i * 4 + 3);
      }
      a.componentType = 5120; // BYTE
      a.normalized = true;
      delete a.min;
      delete a.max;
      usedQuant = true;
      filter = "OCTAHEDRAL";
      mode = "ATTRIBUTES";
    } else if (opts.quantize && uvAccessors.has(ai)) {
      const { values } = readAccessorFloats(srcDoc, srcBin, ai);
      let inUnit = true;
      for (let i = 0; i < values.length; i++) {
        if (values[i] < 0 || values[i] > 1) {
          inUnit = false;
          break;
        }
      }
      if (inUnit) {
        stride = 4; // 2 x u16
        rawBytes = Buffer.alloc(count * 4);
        for (let i = 0; i < count; i++) {
          rawBytes.writeUInt16LE(Math.round(values[i * 2 + 0] * 65535), i * 4 + 0);
          rawBytes.writeUInt16LE(Math.round(values[i * 2 + 1] * 65535), i * 4 + 2);
        }
        a.componentType = 5123; // UNSIGNED_SHORT
        a.normalized = true;
        delete a.min;
        delete a.max;
        usedQuant = true;
        mode = "ATTRIBUTES";
      } else {
        const raw = readRawAccessorBytes(srcDoc, srcBin, ai);
        rawBytes = raw.bytes;
        stride = raw.elemBytes;
        mode = stride % 4 === 0 && stride <= 256 ? "ATTRIBUTES" : null;
      }
    } else if (triIndexAccessors.has(ai) && count % 3 === 0) {
      const raw = readRawAccessorBytes(srcDoc, srcBin, ai);
      rawBytes = raw.bytes;
      stride = raw.elemBytes;
      mode = stride === 2 || stride === 4 ? "TRIANGLES" : null;
    } else {
      const raw = readRawAccessorBytes(srcDoc, srcBin, ai);
      rawBytes = raw.bytes;
      stride = raw.elemBytes;
      if (attrAccessors.has(ai) && stride >= 4 && stride <= 256 && stride % 4 === 0) {
        mode = "ATTRIBUTES";
      }
    }

    a.byteOffset = 0;

    if (opts.meshopt && mode && count > 0) {
      let encoded;
      if (mode === "ATTRIBUTES") {
        let toEnc = new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
        if (filter === "OCTAHEDRAL" && normFloats4) {
          toEnc = MeshoptEncoder.encodeFilterOct(normFloats4, count, stride, 8);
        }
        encoded = MeshoptEncoder.encodeVertexBuffer(toEnc, count, stride);
      } else if (mode === "TRIANGLES") {
        const src = new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
        encoded = MeshoptEncoder.encodeIndexBuffer(src, count, stride);
      }

      const { off, len } = appendBin(Buffer.from(encoded));
      const fbOff = fallbackChunksLen.total;
      fallbackChunksLen.total += rawBytes.length;

      const view = {
        buffer: 1, // fallback buffer
        byteOffset: fbOff,
        byteLength: rawBytes.length,
        ...(mode === "ATTRIBUTES" ? { byteStride: stride } : {}),
        extensions: {
          EXT_meshopt_compression: {
            buffer: 0,
            byteOffset: off,
            byteLength: len,
            byteStride: stride,
            count,
            mode,
            ...(filter !== "NONE" ? { filter } : {}),
          },
        },
      };
      a.bufferView = newViews.length;
      newViews.push(view);
      usedMeshopt = true;
    } else {
      const { off, len } = appendBin(rawBytes);
      const view = {
        buffer: 0,
        byteOffset: off,
        byteLength: len,
        ...(attrAccessors.has(ai) && stride !== TYPE_N[a.type] * COMP_SIZE[a.componentType]
          ? { byteStride: stride }
          : {}),
      };
      a.bufferView = newViews.length;
      newViews.push(view);
    }
  }

  const outBin = Buffer.concat(binChunks);
  doc.bufferViews = newViews;
  doc.buffers = [{ byteLength: outBin.length }];
  if (usedMeshopt) {
    doc.buffers.push({
      byteLength: fallbackChunksLen.total,
      extensions: { EXT_meshopt_compression: { fallback: true } },
    });
    addExt(doc, "EXT_meshopt_compression", true);
  }
  if (usedQuant) {
    addExt(doc, "KHR_mesh_quantization", true);
  }

  return writeGlb(doc, outBin);
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const pos = args.filter((a) => !a.startsWith("--"));
  if (pos.length < 2) {
    console.error("Usage: node scripts/optimize-glb.mjs <in.glb> <out.glb> [--no-quantize] [--no-meshopt] [--json]");
    process.exit(2);
  }
  const [inPath, outPath] = pos;
  const quantize = !flags.has("--no-quantize");
  const meshopt = !flags.has("--no-meshopt");
  const asJson = flags.has("--json");

  const inBuf = readFileSync(inPath);
  const MeshoptEncoder = meshopt ? await loadMeshopt() : null;

  const quantOnlyBuf = quantize ? optimizeGlb(inBuf, { quantize: true, meshopt: false }, null) : inBuf;
  const finalBuf = optimizeGlb(inBuf, { quantize, meshopt }, MeshoptEncoder);
  writeFileSync(outPath, finalBuf);

  const stats = {
    input: inPath,
    output: outPath,
    raw_bytes: inBuf.length,
    quantized_bytes: quantOnlyBuf.length,
    final_bytes: finalBuf.length,
    quant_ratio: Number((quantOnlyBuf.length / inBuf.length).toFixed(3)),
    total_ratio: Number((finalBuf.length / inBuf.length).toFixed(3)),
    savings_pct: Number(((1 - finalBuf.length / inBuf.length) * 100).toFixed(1)),
  };
  if (asJson) {
    console.log(JSON.stringify(stats));
  } else {
    console.log(
      `${inPath} -> ${outPath}: raw=${stats.raw_bytes} B -> quant=${stats.quantized_bytes} B -> final=${stats.final_bytes} B (${stats.savings_pct}% smaller)`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

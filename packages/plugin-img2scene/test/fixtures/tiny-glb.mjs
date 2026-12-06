// Build a minimal GLB 2.0: one triangle with UVs and an embedded PNG as its base colour.
export function tinyGlb(png) {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
  const pad = (n) => (n + 3) & ~3;
  const imgOff = pos.byteLength + uv.byteLength;
  const binLen = pad(imgOff + png.byteLength);
  const bin = new Uint8Array(binLen);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(uv.buffer), pos.byteLength);
  bin.set(png, imgOff);
  const json = {
    asset: { version: "2.0", generator: "img2scene test" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ name: "subject", primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
    textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: "image/png" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: uv.byteLength },
      { buffer: 0, byteOffset: imgOff, byteLength: png.byteLength },
    ],
    buffers: [{ byteLength: binLen }],
  };
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jlen = pad(text.byteLength);
  const jbuf = new Uint8Array(jlen).fill(0x20);
  jbuf.set(text);
  const total = 12 + 8 + jlen + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jbuf, 20);
  dv.setUint32(20 + jlen, binLen, true); dv.setUint32(24 + jlen, 0x004e4942, true); out.set(bin, 28 + jlen);
  return out;
}

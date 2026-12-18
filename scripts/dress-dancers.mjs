#!/usr/bin/env node
// Dress the CC0 Quaternius mannequins as the Bharatanatyam and Kalaripayattu
// dancers of the /demos triptych.
//
// Only the index buffers and materials change: every triangle is classified by
// its bind-pose position and dominant bone into a costume part (skin, hair,
// silk, zari gold, ...), the triangles are regrouped by part into the original
// index buffer view, and one glTF PBR material is written per part. Vertices,
// skin weights and the skeleton stay byte-identical, so the 19-bone BVH
// retargeter, OpenPose keypoints and ControlNet passes see the same rig.
//
//   node scripts/dress-dancers.mjs          # write the dressed GLBs and copy the BVH clips
//   node scripts/dress-dancers.mjs --check  # fail if the committed files are stale
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const out = path.join(root, "apps/docs/public/showcase/indian-dance")
const check = process.argv.includes("--check")

const srgb = (hex) => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255
  return Number((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).toFixed(4))
})

/** A glTF material from a compact description (colours are sRGB hex). */
function material(name, { color, roughness, metallic = 0, sheen, clearcoat, emissive }) {
  const m = { name, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...srgb(color), 1], metallicFactor: metallic, roughnessFactor: roughness } }
  const ext = {}
  if (sheen) ext.KHR_materials_sheen = { sheenColorFactor: srgb(sheen.color), sheenRoughnessFactor: sheen.roughness }
  if (clearcoat) ext.KHR_materials_clearcoat = { clearcoatFactor: clearcoat.factor, clearcoatRoughnessFactor: clearcoat.roughness }
  if (emissive) m.emissiveFactor = srgb(emissive)
  if (Object.keys(ext).length) m.extensions = ext
  return m
}

const SKIN_WARM = { color: "#6e4430", roughness: 0.7, sheen: { color: "#a8705a", roughness: 0.7 } }
const HAIR = { color: "#120c0a", roughness: 0.5, sheen: { color: "#3a2c24", roughness: 0.4 } }
const ZARI_GOLD = { color: "#cf9f45", roughness: 0.4, metallic: 1 }

/**
 * Costume parts per dancer, in draw order. `part(t)` gets one triangle's
 * bind-pose centroid (`x` left, `y` up, `z` forward, metres), its dominant
 * bone (`bone`, sides stripped) and the rig's elbow and wrist reach along
 * the T-posed arm (`elbow`, `wrist`), and returns a part name.
 */
const DANCERS = {
  bharatanatyam: {
    src: "examples/assets/characters/mannequin-f.glb",
    out: "bharatanatyam-dancer.glb",
    parts: {
      skin: material("skin", SKIN_WARM),
      hair: material("hair", HAIR),
      silk: material("kanjeevaram_crimson", { color: "#6a0a1a", roughness: 0.74, sheen: { color: "#b84448", roughness: 0.5 } }),
      pleat: material("kanjeevaram_pleat", { color: "#8a1424", roughness: 0.66, sheen: { color: "#d89a4a", roughness: 0.45 } }),
      zari: material("zari_gold", ZARI_GOLD),
      alta: material("alta_red", { color: "#8f1712", roughness: 0.6 }),
      jasmine: material("jasmine", { color: "#f4efe2", roughness: 0.7, sheen: { color: "#ffffff", roughness: 0.5 } }),
    },
    part: (t) => {
      const ax = Math.abs(t.x)
      if (t.arm) {
        if (/finger_tip/.test(t.bone)) return "alta"
        if (ax > t.wrist - 0.05 && ax < t.wrist - 0.018) return "zari" // bangles
        if (ax < t.elbow - 0.035) return "silk" // elbow-length blouse sleeve
        if (ax < t.elbow - 0.012) return "zari" // sleeve border
        return "skin"
      }
      if (t.bone === "Head" || t.y > 1.555) {
        const face = t.z > 0.03 && t.y < 1.722 && !(Math.abs(t.x) > 0.062 && t.y > 1.62)
        if (face) return Math.abs(t.x) < 0.008 && t.y > 1.7 ? "zari" : "skin" // nethi chutti
        if (t.z < -0.06 && t.y < 1.66 && t.y > 1.6) return "jasmine" // bun garland
        return "hair"
      }
      if (t.y > 1.43) return t.z > 0.03 && t.y < 1.47 ? "zari" : "skin" // necklace, neck
      if (t.y > 1.035) return "silk"
      if (t.y > 0.985) return "zari" // oddiyanam waist belt
      if (t.y > 0.245) {
        // Front fan pleats between the knees: alternating crimson and gold-shot silk.
        if (t.z > 0.02 && ax < 0.075 && t.y < 0.9 && t.y > 0.42) return Math.floor((t.x + 0.2) / 0.018) % 2 ? "pleat" : "silk"
        return "silk"
      }
      if (t.y > 0.205) return "zari" // pyjama hem border
      if (t.y > 0.095 && t.y < 0.135) return "zari" // salangai anklets
      if (t.y < 0.022) return "alta" // painted soles
      return "skin"
    },
  },
  kalaripayattu: {
    src: "examples/assets/characters/mannequin.glb",
    out: "kalaripayattu-dancer.glb",
    parts: {
      skin: material("skin_oiled", { ...SKIN_WARM, color: "#6a412c", roughness: 0.5, clearcoat: { factor: 0.18, roughness: 0.45 } }),
      hair: material("hair", HAIR),
      kachai: material("kachai_white", { color: "#ece4d2", roughness: 0.82, sheen: { color: "#ffffff", roughness: 0.6 } }),
      ochre: material("kachai_ochre", { color: "#c4761e", roughness: 0.66, sheen: { color: "#ffc070", roughness: 0.5 } }),
      thread: material("raksha_thread", { color: "#7a1410", roughness: 0.7 }),
    },
    part: (t) => {
      const ax = Math.abs(t.x)
      if (t.arm) return t.x < 0 && ax > 0.29 && ax < 0.31 ? "thread" : "skin" // right upper-arm thread
      if (t.bone === "Head" || t.y > 1.55) return t.z > 0.03 && t.y < 1.73 && !(Math.abs(t.x) > 0.065 && t.y > 1.63) ? "skin" : "hair"
      if (t.y > 1.05) return "skin"
      if (t.y > 1.015) return "ochre" // waist band
      if (t.y > 0.815) return "kachai"
      if (t.y > 0.785) return "ochre" // hem bands
      return "skin"
    },
  },
}

function readGlb(file) {
  const b = readFileSync(file)
  const jsonLen = b.readUInt32LE(12)
  const json = JSON.parse(b.subarray(20, 20 + jsonLen).toString())
  const binLen = b.readUInt32LE(20 + jsonLen)
  const bin = Buffer.from(b.subarray(28 + jsonLen, 28 + jsonLen + binLen))
  return { json, bin }
}

function writeGlb({ json, bin }) {
  const pad = (buf, fill) => Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4, fill)])
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20)
  const b = pad(bin, 0)
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8)
  const chunk = (len, type) => { const c = Buffer.alloc(8); c.writeUInt32LE(len, 0); c.writeUInt32LE(type, 4); return c }
  return Buffer.concat([header, chunk(j.length, 0x4e4f534a), j, chunk(b.length, 0x004e4942), b])
}

function dress(dancer) {
  const glb = readGlb(path.join(root, dancer.src))
  const { json, bin } = glb
  const typed = (i, T, n) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView]
    return new T(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), a.count * n)
  }
  const skin = json.skins[0]
  const bones = skin.joints.map((n) => json.nodes[n].name)
  const ibm = typed(skin.inverseBindMatrices, Float32Array, 16)
  // Bind-pose joint positions: translation of the inverse of each inverse bind matrix
  // (rigid, so -R^T t).
  const jointPos = (name) => {
    const k = bones.indexOf(name), m = ibm.subarray(k * 16, k * 16 + 16)
    return [0, 1, 2].map((c) => -(m[c * 4] * m[12] + m[c * 4 + 1] * m[13] + m[c * 4 + 2] * m[14]))
  }
  const elbow = Math.abs(jointPos("lowerarm_l")[0])
  const wrist = Math.abs(jointPos("hand_l")[0])
  const boneKind = (name) => name
    .replace(/^(index|middle|ring|pinky|thumb)_0[34](_leaf)?_[lr]$/, "finger_tip")
    .replace(/^(index|middle|ring|pinky|thumb)_0[12]_[lr]$/, "finger")
    .replace(/_[lr]$/, "")
  const armBones = new Set(["upperarm", "lowerarm", "hand", "finger", "finger_tip"])

  const names = Object.keys(dancer.parts)
  json.materials = names.map((n) => dancer.parts[n])
  const used = new Set(json.extensionsUsed ?? [])
  for (const m of json.materials) for (const e of Object.keys(m.extensions ?? {})) used.add(e)
  if (used.size) json.extensionsUsed = [...used].sort()

  const mesh = json.meshes[0]
  const prims = []
  const counts = {}
  for (const prim of mesh.primitives) {
    const P = typed(prim.attributes.POSITION, Float32Array, 3)
    const J = typed(prim.attributes.JOINTS_0, Uint8Array, 4)
    const W = typed(prim.attributes.WEIGHTS_0, Uint8Array, 4)
    const ia = json.accessors[prim.indices]
    if (ia.componentType !== 5123) throw new Error(`${dancer.src}: expected u16 indices`)
    const I = typed(prim.indices, Uint16Array, 1)
    const dominant = (v) => { let best = 0; for (let k = 1; k < 4; k++) if (W[v * 4 + k] > W[v * 4 + best]) best = k; return boneKind(bones[J[v * 4 + best]]) }
    const groups = names.map(() => [])
    for (let f = 0; f < I.length; f += 3) {
      const tri = [I[f], I[f + 1], I[f + 2]]
      const c = [0, 1, 2].map((k) => (P[tri[0] * 3 + k] + P[tri[1] * 3 + k] + P[tri[2] * 3 + k]) / 3)
      const kinds = tri.map(dominant)
      const bone = kinds[0] === kinds[1] || kinds[0] === kinds[2] ? kinds[0] : kinds[1]
      const arm = armBones.has(bone) || (bone === "clavicle" && Math.abs(c[0]) > 0.16)
      const part = dancer.part({ x: c[0], y: c[1], z: c[2], bone, arm, elbow, wrist })
      const g = names.indexOf(part)
      if (g < 0) throw new Error(`unknown part ${part}`)
      groups[g].push(...tri)
    }
    // Regroup in place: same buffer view, same total byte length.
    // The first group reuses the original index accessor.
    const view = json.bufferViews[ia.bufferView]
    const start = ia.byteOffset ?? 0
    let offset = start
    groups.forEach((tris, g) => {
      if (!tris.length) return
      bin.set(new Uint8Array(Uint16Array.from(tris).buffer), (view.byteOffset ?? 0) + offset)
      const accessor = { bufferView: ia.bufferView, byteOffset: offset, componentType: 5123, count: tris.length, type: "SCALAR" }
      let index = prim.indices
      if (offset === start) json.accessors[index] = accessor
      else index = json.accessors.push(accessor) - 1
      prims.push({ attributes: prim.attributes, indices: index, material: g })
      counts[names[g]] = (counts[names[g]] ?? 0) + tris.length / 3
      offset += tris.length * 2
    })
  }
  mesh.primitives = prims
  mesh.name = dancer.out.replace(/\.glb$/, "")
  json.asset = { ...json.asset, generator: "motion-sdk scripts/dress-dancers.mjs (from Quaternius CC0 mannequins)" }
  return { bytes: writeGlb(glb), counts }
}

let stale = 0
const emit = (file, bytes) => {
  const target = path.join(out, file)
  if (check) {
    if (!existsSync(target) || !readFileSync(target).equals(bytes)) { console.error(`stale: ${path.relative(root, target)}`); stale++ }
    return
  }
  writeFileSync(target, bytes)
  console.log(`wrote ${path.relative(root, target)} (${bytes.length} bytes)`)
}
for (const [id, dancer] of Object.entries(DANCERS)) {
  const { bytes, counts } = dress(dancer)
  emit(dancer.out, bytes)
  if (!check) console.log(`  ${id}:`, Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", "))
  const bvh = path.join(root, "examples/assets/mocap", `${id}.bvh`)
  if (check) emit(`${id}.bvh`, readFileSync(bvh))
  else copyFileSync(bvh, path.join(out, `${id}.bvh`))
}
if (stale) process.exit(1)

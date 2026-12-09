// Read the materials of a glTF/GLB (a Blender export, a model from a library) so a scene can
// shade its parts the way the file does. The engine's `model` geometry already imports the
// triangles (with node transforms and skins); this reads the part the engine leaves out: PBR
// factors, alpha modes and the embedded images. Everything stays in TypeScript.
import type { Geometry, Material, Node, Texture, TextureMap } from "../generated.ts";
import { base64, glbDataUri } from "./glb.ts";

interface TexInfo {
  index: number;
  texCoord?: number;
  strength?: number;
  /** normalTexture: XY strength. */
  scale?: number;
  extensions?: { KHR_texture_transform?: { offset?: number[]; scale?: number[]; rotation?: number; texCoord?: number } };
}

interface GltfDoc {
  buffers?: { uri?: string; byteLength: number }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string; name?: string }[];
  textures?: { source?: number }[];
  materials?: {
    name?: string;
    pbrMetallicRoughness?: {
      baseColorFactor?: number[];
      baseColorTexture?: TexInfo;
      metallicFactor?: number;
      roughnessFactor?: number;
      metallicRoughnessTexture?: TexInfo;
    };
    normalTexture?: TexInfo;
    occlusionTexture?: TexInfo;
    emissiveTexture?: TexInfo;
    emissiveFactor?: number[];
    alphaMode?: string;
    alphaCutoff?: number;
    doubleSided?: boolean;
    extensions?: {
      KHR_materials_emissive_strength?: { emissiveStrength?: number };
      KHR_materials_clearcoat?: { clearcoatFactor?: number; clearcoatRoughnessFactor?: number } & Record<string, unknown>;
      KHR_materials_transmission?: { transmissionFactor?: number } & Record<string, unknown>;
      KHR_materials_ior?: { ior?: number };
      KHR_materials_sheen?: { sheenColorFactor?: number[]; sheenRoughnessFactor?: number } & Record<string, unknown>;
      KHR_materials_specular?: { specularFactor?: number; specularColorFactor?: number[] } & Record<string, unknown>;
      KHR_materials_iridescence?: { iridescenceFactor?: number } & Record<string, unknown>;
      KHR_materials_unlit?: object;
      [ext: string]: unknown;
    };
  }[];
  meshes?: { name?: string; primitives: { material?: number; targets?: unknown[] }[]; extras?: { targetNames?: string[] } }[];
  nodes?: { name?: string; mesh?: number }[];
}

export interface GltfPart {
  /** The glTF mesh name: `model.mesh` picks it. */
  name: string;
  /** A key of {@link GltfImport.materials} (the first primitive's material), if it has one. */
  material?: string;
  /**
   * Its morph targets (Blender shape keys), in order: the names `model.morph` and
   * `Player.setMorphWeights` take (glTF `extras.targetNames`; an index string such as `"0"`
   * when the file has no name). Absent when it has none.
   */
  morphTargets?: string[];
}

export interface GltfImport {
  /** What nodes should name as `model.src` (a data URI of the file, or the path you gave). */
  src: string;
  parts: GltfPart[];
  /** Scene materials from the file's PBR factors; add to `scene.materials`. */
  materials: Record<string, Material>;
  /** The file's images (base colour, emissive, occlusion) as data URIs, one per image
   * however many materials share it; add to `scene.textures`. */
  textures: Record<string, Texture>;
  /** What the engine can't show yet, per material (normal and metallic-roughness maps,
   * a part whose primitives use several materials). Empty when everything maps across. */
  skipped: string[];
}

const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, true);

function split(bytes: Uint8Array): { doc: GltfDoc; bin?: Uint8Array } {
  const text = new TextDecoder();
  if (bytes.length > 12 && text.decode(bytes.subarray(0, 4)) === "glTF") {
    let at = 12;
    let doc: GltfDoc | undefined;
    let bin: Uint8Array | undefined;
    while (at + 8 <= bytes.length) {
      const len = u32(bytes, at);
      const type = u32(bytes, at + 4);
      const data = bytes.subarray(at + 8, at + 8 + len);
      if (type === 0x4e4f534a) doc = JSON.parse(text.decode(data));
      else if (type === 0x004e4942 && !bin) bin = data;
      at += 8 + len;
    }
    if (!doc) throw new Error("glb has no JSON chunk");
    return { doc, bin };
  }
  return { doc: JSON.parse(text.decode(bytes)) };
}

const srgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const MAPPED_EXTENSIONS = new Set([
  "KHR_materials_emissive_strength",
  "KHR_materials_clearcoat",
  "KHR_materials_transmission",
  "KHR_materials_ior",
  "KHR_materials_sheen",
  "KHR_materials_specular",
  "KHR_materials_iridescence",
  "KHR_materials_unlit",
]);

const hex = (rgb: number[]): string => "#" + rgb.slice(0, 3).map((c) => Math.round(Math.max(0, Math.min(1, srgb(c))) * 255).toString(16).padStart(2, "0")).join("");
const slug = (s: string) => trimUnderscores(s.replace(/[^A-Za-z0-9_]+/g, "_")) || "material";
// A loop rather than `/^_+|_+$/g`, which is quadratic on long runs of "_".
function trimUnderscores(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === "_") start++;
  while (end > start && s[end - 1] === "_") end--;
  return s.slice(start, end);
}

/**
 * Read a `.glb` (or `.gltf` with embedded buffers) and return its parts, materials and textures.
 * `o.src` is the path nodes will load it from; by default the file is embedded as a data URI.
 *
 * Mapped across: PBR metallic-roughness factors, base-colour, emissive and occlusion textures
 * (embedded or by URI, with `KHR_texture_transform`), `alphaMode` (`MASK` -> `alpha_cutoff`,
 * `BLEND` -> blended `opacity`), `doubleSided`, and the factors of `KHR_materials_emissive_strength`,
 * `_clearcoat` (and its roughness), `_transmission`, `_ior`, `_sheen`, `_specular`, `_iridescence`
 * and `_unlit`. Normal, metallic-roughness and extension textures, and other material extensions
 * (e.g. `_volume`, `_anisotropy`), are listed in `skipped`: the factors still apply.
 */
export function readGltf(bytes: Uint8Array, o: { src?: string } = {}): GltfImport {
  const { doc, bin } = split(bytes);
  const materials: Record<string, Material> = {};
  const textures: Record<string, Texture> = {};
  const skipped: string[] = [];
  const names: string[] = [];
  const imageKeys = new Map<number, string>();
  // One scene texture per glTF image, so materials sharing an atlas share one copy.
  const textureOf = (index: number): string | undefined => {
    const source = doc.textures?.[index]?.source;
    const img = source === undefined ? undefined : doc.images?.[source];
    if (source === undefined || !img) return undefined;
    const known = imageKeys.get(source);
    if (known) return known;
    let src = img.uri;
    if (!src) {
      const view = img.bufferView === undefined ? undefined : doc.bufferViews?.[img.bufferView];
      if (!view || !bin) return undefined;
      const data = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
      src = `data:${img.mimeType ?? "image/png"};base64,${base64(data)}`;
    }
    let key = slug((img.name ?? `image${source}`).replace(/\.(png|jpe?g|webp|ktx2)$/i, ""));
    while (key in textures) key += "_";
    textures[key] = { src };
    imageKeys.set(source, key);
    return key;
  };
  const mapOf = (info: TexInfo): TextureMap | undefined => {
    const texture = textureOf(info.index);
    if (!texture) return undefined;
    const map: TextureMap = { texture };
    const t = info.extensions?.KHR_texture_transform;
    if (t?.scale && (t.scale[0] !== 1 || t.scale[1] !== 1)) map.repeat = [t.scale[0], t.scale[1]];
    if (t?.offset && (t.offset[0] !== 0 || t.offset[1] !== 0)) map.offset = [t.offset[0], t.offset[1]];
    // glTF rotates UVs clockwise in radians; scene maps turn counter-clockwise in degrees.
    if (t?.rotation) map.rotation = (-t.rotation * 180) / Math.PI;
    return map;
  };
  (doc.materials ?? []).forEach((m, i) => {
    let name = slug(m.name ?? `material${i}`);
    while (name in materials) name += "_";
    names[i] = name;
    const pbr = m.pbrMetallicRoughness ?? {};
    const mat: Material = {};
    const f = pbr.baseColorFactor;
    if (f) mat.color = hex(f) as never;
    mat.metalness = pbr.metallicFactor ?? 1;
    mat.roughness = pbr.roughnessFactor ?? 1;
    const e = m.emissiveFactor;
    if (e && e.some((v) => v > 0)) {
      mat.emissive = hex(e) as never;
      mat.emissive_intensity = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
      const em = m.emissiveTexture && mapOf(m.emissiveTexture);
      if (em) mat.emissive_map = em;
    }
    const x = m.extensions ?? {};
    const unit = (v: number) => Math.max(0, Math.min(1, v));
    const cc = x.KHR_materials_clearcoat;
    if (cc?.clearcoatFactor) {
      mat.clearcoat = unit(cc.clearcoatFactor);
      mat.clearcoat_roughness = unit(cc.clearcoatRoughnessFactor ?? 0);
    }
    const tr = x.KHR_materials_transmission?.transmissionFactor;
    if (tr) mat.transmission = unit(tr);
    // glTF allows any ior >= 1 (0 is a legacy "no refraction"); the scene's range is 1..3.
    const ior = x.KHR_materials_ior?.ior;
    if (ior !== undefined && ior >= 1) mat.ior = Math.min(3, ior);
    const sh = x.KHR_materials_sheen;
    const sc = sh?.sheenColorFactor ?? [0, 0, 0];
    const peak = Math.max(sc[0], sc[1], sc[2]);
    if (sh && peak > 0) {
      // Scene sheen is a strength times a colour: put the brightest channel in the strength.
      mat.sheen = unit(peak);
      mat.sheen_color = hex(sc.map((c) => c / peak)) as never;
      mat.sheen_roughness = unit(sh.sheenRoughnessFactor ?? 0);
    }
    // glTF's specular defaults to 1 (F0 0.04); the scene's plain default is lower, so always say it.
    const sp = x.KHR_materials_specular;
    mat.specular = unit(sp?.specularFactor ?? 1);
    const c = sp?.specularColorFactor;
    if (c && c.some((v) => v !== 1)) mat.specular_color = hex(c) as never;
    const ir = x.KHR_materials_iridescence?.iridescenceFactor;
    if (ir) mat.iridescence = unit(ir);
    if (x.KHR_materials_unlit) mat.unlit = true;
    for (const [ext, v] of Object.entries(x)) {
      if (!MAPPED_EXTENSIONS.has(ext)) skipped.push(`${name}: ${ext}`);
      if (!v || typeof v !== "object") continue;
      for (const key of Object.keys(v)) if (key.endsWith("Texture")) skipped.push(`${name}: ${ext}.${key}`);
    }
    if (pbr.baseColorTexture) {
      const map = mapOf(pbr.baseColorTexture);
      if (map) mat.map = map;
    }
    if (m.occlusionTexture && (m.occlusionTexture.strength ?? 1) > 0) {
      const ao = mapOf(m.occlusionTexture);
      if (ao) mat.occlusion_map = ao;
    }
    if (m.alphaMode === "MASK") mat.alpha_cutoff = Math.max(0, Math.min(1, m.alphaCutoff ?? 0.5));
    else if (m.alphaMode === "BLEND" && f && f[3] < 1) mat.opacity = f[3];
    if (m.doubleSided) mat.double_sided = true;
    if (m.normalTexture) {
      const nm = mapOf(m.normalTexture);
      const k = m.normalTexture.scale ?? 1;
      if (nm) mat.normal_map = nm;
      if (nm && k !== 1) mat.normal_scale = Math.max(0, Math.min(10, k));
    }
    if (pbr.metallicRoughnessTexture) {
      const mr = mapOf(pbr.metallicRoughnessTexture);
      if (mr) mat.metallic_roughness_map = mr;
    }
    // Normal and metal/rough maps are read with the first UV set.
    for (const [key, t] of [["normalTexture", m.normalTexture], ["metallicRoughnessTexture", pbr.metallicRoughnessTexture]] as const) {
      if (t?.texCoord) skipped.push(`${name}: ${key}.texCoord ${t.texCoord} (read with TEXCOORD_0)`);
    }
    materials[name] = mat;
  });
  const parts: GltfPart[] = (doc.meshes ?? []).map((m, i) => {
    const name = m.name ?? doc.nodes?.find((n) => n.mesh === i)?.name ?? `mesh${i}`;
    const used = [...new Set(m.primitives.map((p) => p.material).filter((x) => x !== undefined))];
    if (used.length > 1) skipped.push(`${name}: ${used.length} materials on one mesh (shaded with the first)`);
    const mi = used[0];
    const count = m.primitives[0]?.targets?.length ?? 0;
    const morphTargets = Array.from({ length: count }, (_, k) => m.extras?.targetNames?.[k] || String(k));
    return { name, ...(mi !== undefined && names[mi] ? { material: names[mi] } : {}), ...(count ? { morphTargets } : {}) };
  });
  return { src: o.src ?? glbDataUri(bytes), parts, materials, textures, skipped };
}

/**
 * Scene nodes for an import: one mesh node per part, shaded with the file's own materials
 * (`fallback` for parts that have none). Spread into `nodes`; spread `materials` and `textures`
 * into the scene. A glTF mesh whose primitives use several materials gets its first one.
 */
export function gltfNodes(imp: GltfImport, o: { id: string; parent?: Node; fallback?: string; cast_shadows?: boolean }): Record<string, Node> {
  const out: Record<string, Node> = { [o.id]: { ...(o.parent ?? {}) } };
  for (const p of imp.parts) {
    const geometry: Geometry = { model: { src: imp.src, mesh: p.name } };
    out[`${o.id}_${slug(p.name)}`] = {
      parent: o.id,
      mesh: { geometry, material: p.material ?? o.fallback ?? "default", ...(o.cast_shadows === undefined ? {} : { cast_shadows: o.cast_shadows }) },
    };
  }
  return out;
}

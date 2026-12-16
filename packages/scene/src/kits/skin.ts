// Bake the maps a skin material reads (`materials.<id>.skin`) from a head mesh with ARKit-named blend
// shapes: where the lips, oily skin, teeth and the mouth's depth are (`regions`), how thick and curved
// the flesh is and where pores show (`shape`), and expression wrinkles with the mask that ties each
// group to its blend shapes (`wrinkles.map`, `wrinkles.mask`). Everything is measured from the mesh
// itself (its blend shapes say where the lips are and how the skin bunches), so no scan or
// hand-painted data goes in; a base colour map, when given, sharpens the lip border and lets the
// teeth, gums and tongue be repainted.
import type { Vec3 } from "../generated.ts";

/** A head mesh in metres: one primitive's attributes and its blend shapes (position offsets). */
export interface SkinHead {
  positions: Float32Array;
  /** Vertex normals (computed from the triangles when left out). */
  normals?: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /** Position offsets by blend shape name (`jawOpen`, `mouthPucker`, ...). */
  targets?: Record<string, Float32Array>;
}

/** 8-bit RGBA pixels, row-major, top row first (glTF's UV origin). */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface SkinMapOptions {
  /** Size of `regions` and `shape` (default 1024). */
  size?: number;
  /** Size of the wrinkle normal map and its mask (default `size`). Fine crow's feet want 2048. */
  wrinkleSize?: number;
  /** The head's up and facing directions in mesh space (default +Y and +Z). */
  up?: Vec3;
  front?: Vec3;
  /** Base colour map: finds the lip border and the teeth, and comes back repainted as `color`. */
  color?: Rgba;
  /** Flesh thickness in millimetres that `shape` red 1 stands for (the material's `thickness`, default 20). */
  thickness?: number;
}

export interface SkinMaps {
  /** Red lips, green oily skin, blue tooth enamel, alpha the mouth's depth. */
  regions: Rgba;
  /** Red thickness, green curvature (1 a 1 cm radius), blue where light scatters, alpha pores. */
  shape: Rgba;
  /** Crease normal map (the `normal_map` convention) for `wrinkles.map`. */
  wrinkles: Rgba;
  /** Red forehead, green crow's feet, blue nose-to-mouth folds, for `wrinkles.mask`. */
  mask: Rgba;
  /** The colour map with the teeth, gums and tongue repainted (when `color` was given). */
  color?: Rgba;
  /** For the material: `lips.angle`, `lips.crease_scale` and `pores.scale` that fit this head. */
  lips: { angle: number; crease_scale: number };
  pores: { scale: number };
  /** Where things were found, in mesh space. */
  found: { mouth: Vec3; eyes: Vec3[]; nose: Vec3; teeth: number; tongue: number; gums: number };
}

/** Blend shapes that move the lips more than anything around them. */
const LIP_SHAPES = ["mouthPucker", "mouthFunnel", "mouthRollLower", "mouthRollUpper"];
/** The groups `Wrinkles` drives, with the shapes that bunch the skin. */
const GROUPS = {
  brow: ["browInnerUp", "browOuterUpLeft", "browOuterUpRight"],
  squint: ["eyeSquintLeft", "eyeSquintRight", "cheekSquintLeft", "cheekSquintRight"],
  smile: ["mouthSmileLeft", "mouthSmileRight"],
};
/** Distance from the lips' front to the throat (metres): regions alpha 1. */
const MOUTH_DEPTH = 0.05;
/** Pore spacing and lip crease spacing in metres. */
const PORE_GAP = 0.0007;
const CREASE_GAP = 0.0011;

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const band = (x: number, lo: number, hi: number, soft: number) => smooth(lo - soft, lo + soft, x) * (1 - smooth(hi - soft, hi + soft, x));
const byte = (x: number) => Math.round(clamp01(x) * 255);

/** The value below which a fraction `q` of `xs` falls. */
function quantile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** A triangle mesh primitive out of a GLB by mesh name, blend shape names from `extras.targetNames`. */
export function glbMesh(glb: Uint8Array, name: string): SkinHead {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  const binAt = 20 + jsonLen + 8;
  const mesh = gltf.meshes.find((m: { name?: string }) => m.name === name);
  if (!mesh) throw new Error(`glbMesh: no mesh named ${name}`);
  const read = (index: number): Float32Array => {
    const a = gltf.accessors[index];
    const view = gltf.bufferViews[a.bufferView];
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as string] ?? 1;
    const size = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 }[a.componentType as number] ?? 4;
    const stride = view.byteStride ?? size * comps;
    const start = binAt + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = new Float32Array(a.count * comps);
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < comps; c++) {
        const o = start + k * stride + c * size;
        const t = a.componentType;
        let v =
          t === 5126 ? dv.getFloat32(o, true) : t === 5125 ? dv.getUint32(o, true) : t === 5123 ? dv.getUint16(o, true) : t === 5122 ? dv.getInt16(o, true) : t === 5121 ? dv.getUint8(o) : dv.getInt8(o);
        if (a.normalized) v = t === 5123 ? v / 65535 : t === 5122 ? Math.max(v / 32767, -1) : t === 5121 ? v / 255 : Math.max(v / 127, -1);
        out[k * comps + c] = v;
      }
    return out;
  };
  const p = mesh.primitives[0];
  const names: string[] = mesh.extras?.targetNames ?? [];
  const targets: Record<string, Float32Array> = {};
  (p.targets ?? []).forEach((t: { POSITION?: number }, i: number) => {
    if (t.POSITION !== undefined) targets[names[i] ?? `target${i}`] = read(t.POSITION);
  });
  const positions = read(p.attributes.POSITION);
  const indices = p.indices === undefined ? Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) : Uint32Array.from(read(p.indices));
  return {
    positions,
    normals: p.attributes.NORMAL === undefined ? undefined : read(p.attributes.NORMAL),
    uvs: read(p.attributes.TEXCOORD_0),
    indices,
    targets,
  };
}

/** Texels covered by the mesh's UVs: the triangle under each and its barycentric weights. */
interface Raster {
  size: number;
  tri: Int32Array;
  bary: Float32Array;
}

function raster(head: SkinHead, size: number, keep: (t: number) => boolean): Raster {
  const { uvs: U, indices: I } = head;
  const tri = new Int32Array(size * size).fill(-1);
  const bary = new Float32Array(size * size * 3);
  for (let t = 0; t < I.length / 3; t++) {
    if (!keep(t)) continue;
    const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    const ax = U[a * 2] * size;
    const ay = U[a * 2 + 1] * size;
    const bx = U[b * 2] * size;
    const by = U[b * 2 + 1] * size;
    const cx = U[c * 2] * size;
    const cy = U[c * 2 + 1] * size;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
        const w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const i = y * size + x;
        tri[i] = t;
        bary[i * 3] = w0;
        bary[i * 3 + 1] = w1;
        bary[i * 3 + 2] = w2;
      }
  }
  return { size, tri, bary };
}

/** Spread covered texels into `passes` texels of empty border, so filtering at UV seams finds data. */
function dilate(img: Float32Array, ch: number, valid: Uint8Array, size: number, passes: number) {
  let cur = valid.slice();
  const acc = new Float32Array(ch);
  for (let p = 0; p < passes; p++) {
    const next = cur.slice();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (cur[i]) continue;
        let n = 0;
        acc.fill(0);
        for (let k = 0; k < 4; k++) {
          const xx = x + (k === 0 ? 1 : k === 1 ? -1 : 0);
          const yy = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
          const j = yy * size + xx;
          if (!cur[j]) continue;
          for (let c = 0; c < ch; c++) acc[c] += img[j * ch + c];
          n++;
        }
        if (!n) continue;
        for (let c = 0; c < ch; c++) img[i * ch + c] = acc[c] / n;
        next[i] = 1;
      }
    cur = next;
  }
}

function blur(img: Float32Array, size: number, valid: Uint8Array) {
  const out = img.slice();
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (!valid[i]) continue;
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
          const j = yy * size + xx;
          if (!valid[j]) continue;
          s += img[j];
          n++;
        }
      out[i] = s / n;
    }
  img.set(out);
}

function sampleColor(img: Rgba, u: number, v: number): V3 {
  const x = Math.min(img.width - 1, Math.max(0, Math.floor(u * img.width)));
  const y = Math.min(img.height - 1, Math.max(0, Math.floor(v * img.height)));
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
const luma = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const redness = (c: V3) => (c[0] - c[1]) / (c[0] + c[1] + c[2] + 1);

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/**
 * Bake a head's skin maps. Needs the ARKit lip shapes (`mouthPucker`, `mouthFunnel`, `mouthRoll*`) to find
 * the lips, `eyeBlink*` for the eyes and the wrinkle groups' shapes (`browInnerUp`..., `eyeSquint*`,
 * `cheekSquint*`, `mouthSmile*`) for the creases; parts it can't find are left out of the maps.
 */
export function skinMaps(head: SkinHead, o: SkinMapOptions = {}): SkinMaps {
  const P = head.positions;
  const I = head.indices;
  const n = P.length / 3;
  const nt = I.length / 3;
  const up = unit((o.up ?? [0, 1, 0]) as V3);
  const front = unit((o.front ?? [0, 0, 1]) as V3);
  const right = unit(cross(up, front));
  const pos = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const targets = head.targets ?? {};
  const motion = (name: string): Float32Array => {
    const t = targets[name];
    const m = new Float32Array(n);
    if (t) for (let i = 0; i < n; i++) m[i] = Math.hypot(t[i * 3], t[i * 3 + 1], t[i * 3 + 2]);
    return m;
  };

  const N = head.normals ?? new Float32Array(n * 3);
  if (!head.normals) {
    for (let t = 0; t < nt; t++) {
      const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
      const f = cross(sub(pos(b), pos(a)), sub(pos(c), pos(a)));
      for (const v of [a, b, c]) for (let k = 0; k < 3; k++) N[v * 3 + k] += f[k];
    }
    for (let i = 0; i < n; i++) {
      const u = unit([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]);
      N.set(u, i * 3);
    }
  }
  const nrm = (i: number): V3 => [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];

  // Connected parts: the skin is the largest; eyes, teeth, gums and tongue are separate pieces.
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let t = 0; t < nt; t++) {
    const a = find(I[t * 3]);
    parent[find(I[t * 3 + 1])] = a;
    parent[find(I[t * 3 + 2])] = a;
  }
  const partOf = new Int32Array(n);
  const roots = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!roots.has(r)) roots.set(r, roots.size);
    partOf[i] = roots.get(r)!;
  }
  const parts = Array.from({ length: roots.size }, () => ({ verts: [] as number[], centroid: [0, 0, 0] as V3, kind: "other" as "skin" | "eye" | "teeth" | "gums" | "tongue" | "other" }));
  for (let i = 0; i < n; i++) parts[partOf[i]].verts.push(i);
  for (const p of parts) {
    const c: V3 = [0, 0, 0];
    for (const i of p.verts) for (let k = 0; k < 3; k++) c[k] += P[i * 3 + k] / p.verts.length;
    p.centroid = c;
  }
  const skin = parts.reduce((best, p, i) => (p.verts.length > parts[best].verts.length ? i : best), 0);
  parts[skin].kind = "skin";
  const onSkin = (i: number) => partOf[i] === skin;

  // The lips: what the lip shapes move most.
  const lipMotion = new Float32Array(n);
  for (const name of LIP_SHAPES) {
    const m = motion(name);
    for (let i = 0; i < n; i++) if (onSkin(i)) lipMotion[i] = Math.max(lipMotion[i], m[i]);
  }
  const lipRef = quantile(
    parts[skin].verts.map((i) => lipMotion[i]),
    0.995,
  );
  const lipV = new Float32Array(n);
  for (let i = 0; i < n; i++) lipV[i] = lipRef > 0 ? clamp01(lipMotion[i] / lipRef) : 0;
  const mouth: V3 = [0, 0, 0];
  let lipW = 0;
  let lipFront = -Infinity;
  for (const i of parts[skin].verts) {
    const w = lipV[i] ** 4;
    for (let k = 0; k < 3; k++) mouth[k] += P[i * 3 + k] * w;
    lipW += w;
    if (lipV[i] > 0.5) lipFront = Math.max(lipFront, dot(pos(i), front));
  }
  for (let k = 0; k < 3; k++) mouth[k] /= lipW || 1;
  if (!Number.isFinite(lipFront)) lipFront = dot(mouth, front);

  // The eyes: the pieces the blinking lids close over.
  const lids: V3[] = [];
  const corners: V3[] = [];
  for (const name of ["eyeBlinkLeft", "eyeBlinkRight"]) {
    const m = motion(name);
    const max = Math.max(0, ...parts[skin].verts.map((i) => m[i]));
    if (max <= 0) continue;
    const c: V3 = [0, 0, 0];
    let w = 0;
    for (const i of parts[skin].verts) {
      const k = (m[i] / max) ** 2;
      for (let j = 0; j < 3; j++) c[j] += P[i * 3 + j] * k;
      w += k;
    }
    lids.push([c[0] / w, c[1] / w, c[2] / w]);
  }
  for (const p of parts) {
    if (p.kind !== "other") continue;
    if (lids.some((l) => len(sub(p.centroid, l)) < 0.025)) p.kind = "eye";
  }
  const eyes = parts.filter((p) => p.kind === "eye").map((p) => p.centroid);
  const eyeMid: V3 = lids.length === 2 ? [(lids[0][0] + lids[1][0]) / 2, (lids[0][1] + lids[1][1]) / 2, (lids[0][2] + lids[1][2]) / 2] : [mouth[0] + up[0] * 0.07, mouth[1] + up[1] * 0.07, mouth[2] + up[2] * 0.07];
  const eyeGap = lids.length === 2 ? len(sub(lids[0], lids[1])) : 0.062;
  // Outer eye corners, where crow's feet fan out.
  for (const l of lids) {
    const side = Math.sign(dot(sub(l, eyeMid), right)) || 1;
    const m = motion(lids.indexOf(l) === 0 ? "eyeBlinkLeft" : "eyeBlinkRight");
    const max = Math.max(...parts[skin].verts.map((i) => m[i]));
    let best = l;
    let far = -Infinity;
    for (const i of parts[skin].verts) {
      if (m[i] < 0.25 * max) continue;
      const s = dot(sub(pos(i), eyeMid), right) * side;
      if (s > far) {
        far = s;
        best = pos(i);
      }
    }
    corners.push(best);
  }

  // Inside the mouth: tongue (what `tongueOut` moves), teeth (the brightest pieces), the rest gums.
  const tongueMove = motion("tongueOut");
  const inner = parts.filter((p) => p.kind === "other" && len(sub(p.centroid, mouth)) < 0.05 && dot(p.centroid, front) < lipFront);
  for (const p of inner) p.kind = Math.max(...p.verts.map((i) => tongueMove[i])) > 0.001 ? "tongue" : "gums";
  const tone = (p: (typeof parts)[number]) =>
    o.color ? p.verts.reduce((s, i) => s + luma(sampleColor(o.color!, head.uvs[i * 2], head.uvs[i * 2 + 1])), 0) / p.verts.length : 0;
  const brightest = Math.max(0, ...inner.filter((p) => p.kind === "gums").map(tone));
  if (brightest > 0) for (const p of inner) if (p.kind === "gums" && tone(p) >= 0.45 * brightest) p.kind = "teeth";

  // The nose tip: the most forward skin between the eyes and the mouth.
  let nose: V3 = eyeMid;
  let nf = -Infinity;
  const mouthH = dot(sub(mouth, eyeMid), up);
  for (const i of parts[skin].verts) {
    const q = sub(pos(i), eyeMid);
    if (Math.abs(dot(q, right)) > 0.015 || dot(q, up) > 0 || dot(q, up) < mouthH * 0.8) continue;
    if (dot(pos(i), front) > nf) {
      nf = dot(pos(i), front);
      nose = pos(i);
    }
  }

  // Per-vertex fields.
  const kindOf = (i: number) => parts[partOf[i]].kind;
  const oil = new Float32Array(n);
  const pore = new Float32Array(n);
  const scatter = new Float32Array(n);
  const enamel = new Float32Array(n);
  const depth = new Float32Array(n);
  const inside = new Float32Array(n);
  const faceFront = dot(nose, front);
  let lipHalf = 0;
  for (const i of parts[skin].verts) if (lipV[i] > 0.5) lipHalf = Math.max(lipHalf, Math.abs(dot(sub(pos(i), mouth), right)));
  for (let i = 0; i < n; i++) {
    const k = kindOf(i);
    const p = pos(i);
    const q = sub(p, eyeMid);
    const lat = Math.abs(dot(q, right)) / eyeGap;
    const h = dot(q, up);
    const facing = smooth(0.09, 0.05, faceFront - dot(p, front));
    if (k === "skin") {
      const forehead = band(h, 0.018, 0.085, 0.012) * (1 - smooth(0.55, 0.8, lat));
      const noseZone = band(h, mouthH + 0.014, 0.004, 0.006) * (1 - smooth(0.18, 0.32, lat));
      const chin = band(h, mouthH - 0.055, mouthH - 0.02, 0.008) * (1 - smooth(0.3, 0.45, lat));
      oil[i] = Math.max(forehead, noseZone, chin) * facing;
      const lid = Math.min(...lids.map((l) => len(sub(p, l))), 1);
      pore[i] = (0.55 + 0.45 * facing) * (1 - 0.15 * forehead) * (0.5 + 0.5 * smooth(0.01, 0.02, lid));
      scatter[i] = 1;
      // Only the inner lips: puckering moves the cheeks too, and they are behind the lips as well.
      const behind = lipFront - dot(p, front);
      const m = sub(p, mouth);
      const onLip = 1 - smooth(lipHalf, lipHalf + 0.004, Math.abs(dot(m, right)));
      depth[i] = lipV[i] > 0.3 ? clamp01((behind - 0.006) / MOUTH_DEPTH) * 0.3 * smooth(0.3, 0.6, lipV[i]) * onLip : 0;
    } else if (k === "teeth" || k === "gums" || k === "tongue") {
      depth[i] = Math.max(0.04, clamp01((lipFront - dot(p, front)) / MOUTH_DEPTH));
      scatter[i] = k === "teeth" ? 0.3 : 1;
      enamel[i] = k === "teeth" ? 1 : 0;
      inside[i] = 1;
      oil[i] = 0.5;
    } else {
      oil[i] = 0.5;
    }
  }

  // Flesh thickness: inward along the normal to the far side of the skin.
  const skinTris: number[] = [];
  for (let t = 0; t < nt; t++) if (onSkin(I[t * 3])) skinTris.push(t);
  const thick = new Float32Array(n).fill(1);
  const thicknessMm = o.thickness ?? 20;
  for (const i of parts[skin].verts) {
    const d: V3 = [-N[i * 3], -N[i * 3 + 1], -N[i * 3 + 2]];
    const org: V3 = [P[i * 3] + d[0] * 1e-4, P[i * 3 + 1] + d[1] * 1e-4, P[i * 3 + 2] + d[2] * 1e-4];
    let best = Infinity;
    for (const t of skinTris) {
      const a = I[t * 3];
      const b = I[t * 3 + 1];
      const c = I[t * 3 + 2];
      if (a === i || b === i || c === i) continue;
      const e1 = sub(pos(b), pos(a));
      const e2 = sub(pos(c), pos(a));
      const pv = cross(d, e2);
      const det = dot(e1, pv);
      if (Math.abs(det) < 1e-14) continue;
      const tv = sub(org, pos(a));
      const u = dot(tv, pv) / det;
      if (u < 0 || u > 1) continue;
      const qv = cross(tv, e1);
      const v = dot(d, qv) / det;
      if (v < 0 || u + v > 1) continue;
      const dist = dot(e2, qv) / det;
      if (dist > 2e-4 && dist < best) best = dist;
    }
    thick[i] = Number.isFinite(best) ? clamp01((best * 1000) / thicknessMm) : 1;
  }

  // Curvature in 1/cm from how fast the normal turns along each edge.
  const curv = new Float32Array(n);
  const deg = new Float32Array(n);
  const edges: [number, number][] = [];
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const a = I[t * 3 + e];
      const b = I[t * 3 + ((e + 1) % 3)];
      edges.push([a, b]);
      const l = len(sub(pos(a), pos(b)));
      if (l < 1e-7) continue;
      const k = len(sub(nrm(a), nrm(b))) / l / 100;
      curv[a] += k;
      curv[b] += k;
      deg[a]++;
      deg[b]++;
    }
  for (let i = 0; i < n; i++) curv[i] = deg[i] ? curv[i] / deg[i] : 0;
  const relax = (f: Float32Array, passes: number) => {
    for (let p = 0; p < passes; p++) {
      const s = new Float32Array(n);
      const c = new Float32Array(n);
      for (const [a, b] of edges) {
        if (partOf[a] !== partOf[b]) continue;
        s[a] += f[b];
        s[b] += f[a];
        c[a]++;
        c[b]++;
      }
      for (let i = 0; i < n; i++) if (c[i]) f[i] = 0.5 * f[i] + (0.5 * s[i]) / c[i];
    }
  };
  relax(curv, 2);
  relax(thick, 1);

  // Expression wrinkles: how much each group's shapes squash the skin.
  const squash = Object.fromEntries(
    Object.entries(GROUPS).map(([group, shapes]) => {
      const disp = new Float32Array(n * 3);
      for (const s of shapes) {
        const t = targets[s];
        if (t) for (let k = 0; k < n * 3; k++) disp[k] += t[k];
      }
      const c = new Float32Array(n);
      const w = new Float32Array(n);
      for (const t of skinTris) {
        const [a, b, cc] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
        const e1 = sub(pos(b), pos(a));
        const e2 = sub(pos(cc), pos(a));
        const fn = cross(e1, e2);
        const area = len(fn) / 2;
        if (area < 1e-12) continue;
        const x = unit(e1);
        const y = unit(cross(unit(fn), x));
        const r = [dot(e1, x), dot(e2, x), dot(e1, y), dot(e2, y)];
        const det = r[0] * r[3] - r[1] * r[2];
        if (Math.abs(det) < 1e-14) continue;
        const inv = [r[3] / det, -r[1] / det, -r[2] / det, r[0] / det];
        const d1 = sub([disp[b * 3], disp[b * 3 + 1], disp[b * 3 + 2]], [disp[a * 3], disp[a * 3 + 1], disp[a * 3 + 2]]);
        const d2 = sub([disp[cc * 3], disp[cc * 3 + 1], disp[cc * 3 + 2]], [disp[a * 3], disp[a * 3 + 1], disp[a * 3 + 2]]);
        const q1: V3 = [e1[0] + d1[0], e1[1] + d1[1], e1[2] + d1[2]];
        const q2: V3 = [e2[0] + d2[0], e2[1] + d2[1], e2[2] + d2[2]];
        // Deformation gradient F (3x2) = Q R^-1; its smallest stretch is the squash.
        const f1: V3 = [q1[0] * inv[0] + q2[0] * inv[2], q1[1] * inv[0] + q2[1] * inv[2], q1[2] * inv[0] + q2[2] * inv[2]];
        const f2: V3 = [q1[0] * inv[1] + q2[0] * inv[3], q1[1] * inv[1] + q2[1] * inv[3], q1[2] * inv[1] + q2[2] * inv[3]];
        const c11 = dot(f1, f1);
        const c12 = dot(f1, f2);
        const c22 = dot(f2, f2);
        const tr = (c11 + c22) / 2;
        const lmin = tr - Math.sqrt(Math.max(0, ((c11 - c22) / 2) ** 2 + c12 * c12));
        const k = Math.max(0, 1 - Math.sqrt(Math.max(lmin, 0)));
        for (const v of [a, b, cc]) {
          c[v] += k * area;
          w[v] += area;
        }
      }
      for (let i = 0; i < n; i++) c[i] = w[i] ? c[i] / w[i] : 0;
      relax(c, 2);
      const ref = quantile(
        parts[skin].verts.map((i) => c[i]),
        0.99,
      );
      for (let i = 0; i < n; i++) c[i] = ref > 0 ? clamp01(c[i] / ref) : 0;
      return [group, c];
    }),
  ) as Record<keyof typeof GROUPS, Float32Array>;

  // UV scale (metres per UV unit) on the face and on the lips, for pore and crease spacing.
  const uvScale = (pick: (t: number) => boolean) => {
    let a3 = 0;
    let a2 = 0;
    for (const t of skinTris) {
      if (!pick(t)) continue;
      const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
      a3 += len(cross(sub(pos(b), pos(a)), sub(pos(c), pos(a)))) / 2;
      const U = head.uvs;
      a2 += Math.abs((U[b * 2] - U[a * 2]) * (U[c * 2 + 1] - U[a * 2 + 1]) - (U[c * 2] - U[a * 2]) * (U[b * 2 + 1] - U[a * 2 + 1])) / 2;
    }
    return a2 > 0 ? Math.sqrt(a3 / a2) : 0.5;
  };
  const faceScale = uvScale((t) => len(sub(pos(I[t * 3]), nose)) < 0.06);
  const lipScale = uvScale((t) => lipV[I[t * 3]] > 0.5);

  // The mouth line in UV space, from the lip triangles' UV mapping of `right`.
  let au = 0;
  let av = 0;
  for (const t of skinTris) {
    const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    if (lipV[a] < 0.5) continue;
    const U = head.uvs;
    const e1 = sub(pos(b), pos(a));
    const e2 = sub(pos(c), pos(a));
    const du1 = U[b * 2] - U[a * 2];
    const dv1 = U[b * 2 + 1] - U[a * 2 + 1];
    const du2 = U[c * 2] - U[a * 2];
    const dv2 = U[c * 2 + 1] - U[a * 2 + 1];
    // UV change per unit step along `right`, through the edges' least-squares fit.
    const g11 = dot(e1, e1);
    const g12 = dot(e1, e2);
    const g22 = dot(e2, e2);
    const det = g11 * g22 - g12 * g12;
    if (det < 1e-18) continue;
    const r1 = dot(e1, right);
    const r2 = dot(e2, right);
    const s1 = (g22 * r1 - g12 * r2) / det;
    const s2 = (g11 * r2 - g12 * r1) / det;
    au += s1 * du1 + s2 * du2;
    av += s1 * dv1 + s2 * dv2;
  }
  const flipDir = au < 0 ? -1 : 1;
  const angle = Math.round(((Math.atan2(av * flipDir, au * flipDir) * 180) / Math.PI) * 10) / 10;

  const size = o.size ?? 1024;
  const r = raster(head, size, () => true);
  const at = (f: Float32Array, i: number) => {
    const t = r.tri[i];
    return f[I[t * 3]] * r.bary[i * 3] + f[I[t * 3 + 1]] * r.bary[i * 3 + 1] + f[I[t * 3 + 2]] * r.bary[i * 3 + 2];
  };
  const uvAt = (rr: Raster, i: number): [number, number] => {
    const t = rr.tri[i];
    const U = head.uvs;
    let u = 0;
    let v = 0;
    for (let k = 0; k < 3; k++) {
      u += U[I[t * 3 + k] * 2] * rr.bary[i * 3 + k];
      v += U[I[t * 3 + k] * 2 + 1] * rr.bary[i * 3 + k];
    }
    return [u, v];
  };
  const valid = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) valid[i] = r.tri[i] >= 0 ? 1 : 0;

  // Lips per texel: the shapes' region, narrowed to where the colour map is redder than the skin around it.
  const lips = new Float32Array(size * size);
  const skinRed: number[] = [];
  const lipRed: number[] = [];
  const red = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    if (!valid[i] || !onSkin(I[r.tri[i] * 3])) continue;
    const lv = at(lipV, i);
    if (o.color) {
      const [u, v] = uvAt(r, i);
      red[i] = redness(sampleColor(o.color, u, v));
      if (lv > 0.75) lipRed.push(red[i]);
      else if (lv > 0.08 && lv < 0.3) skinRed.push(red[i]);
    }
    lips[i] = lv;
  }
  const s0 = quantile(skinRed, 0.5);
  const s1 = quantile(lipRed, 0.5);
  const byColor = o.color && lipRed.length > 0 && s1 > s0;
  for (let i = 0; i < size * size; i++) {
    if (!valid[i]) continue;
    const lv = lips[i];
    lips[i] = byColor ? smooth(s0 + 0.3 * (s1 - s0), s0 + 0.75 * (s1 - s0), red[i]) * smooth(0.06, 0.3, lv) : smooth(0.35, 0.65, lv);
  }
  blur(lips, size, valid);
  blur(lips, size, valid);

  const regions = new Float32Array(size * size * 4);
  const shape = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    if (!valid[i]) continue;
    regions.set([lips[i], at(oil, i), at(enamel, i) > 0.5 ? 1 : 0, at(depth, i)], i * 4);
    shape.set([at(thick, i), Math.max(at(curv, i), 1 / 255), at(scatter, i), at(pore, i)], i * 4);
  }
  dilate(regions, 4, valid, size, 8);
  dilate(shape, 4, valid, size, 8);
  const toRgba = (f: Float32Array, s: number): Rgba => ({ width: s, height: s, data: Uint8Array.from(f, byte) });

  // Wrinkle heights (metres) per texel, then their normals.
  const ws = o.wrinkleSize ?? size;
  const wr = ws === size ? r : raster(head, ws, () => true);
  const wvalid = new Uint8Array(ws * ws);
  const h = new Float32Array(ws * ws);
  const mask = new Float32Array(ws * ws * 4);
  const atW = (f: Float32Array, i: number) => {
    const t = wr.tri[i];
    return f[I[t * 3]] * wr.bary[i * 3] + f[I[t * 3 + 1]] * wr.bary[i * 3 + 1] + f[I[t * 3 + 2]] * wr.bary[i * 3 + 2];
  };
  const posW = (i: number): V3 => {
    const t = wr.tri[i];
    const p: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) p[c] += P[I[t * 3 + k] * 3 + c] * wr.bary[i * 3 + k];
    return p;
  };
  const metric = new Float32Array(nt * 2);
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    const U = head.uvs;
    const e1 = sub(pos(b), pos(a));
    const e2 = sub(pos(c), pos(a));
    const du1 = U[b * 2] - U[a * 2];
    const dv1 = U[b * 2 + 1] - U[a * 2 + 1];
    const du2 = U[c * 2] - U[a * 2];
    const dv2 = U[c * 2 + 1] - U[a * 2 + 1];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-14) continue;
    const pu: V3 = [(e1[0] * dv2 - e2[0] * dv1) / det, (e1[1] * dv2 - e2[1] * dv1) / det, (e1[2] * dv2 - e2[2] * dv1) / det];
    const pv: V3 = [(e2[0] * du1 - e1[0] * du2) / det, (e2[1] * du1 - e1[1] * du2) / det, (e2[2] * du1 - e1[2] * du2) / det];
    metric[t * 2] = len(pu);
    metric[t * 2 + 1] = len(pv);
  }
  // Nose-to-mouth folds: a gentle curve from beside each nostril wing to just outside the mouth corner,
  // measured across the face (seen from the front).
  const folds: { side: number; at: V3[] }[] = [];
  for (const side of [-1, 1]) {
    let corner: V3 | undefined;
    let far = 0;
    for (const i of parts[skin].verts) {
      const s = dot(sub(pos(i), mouth), right) * side;
      if (lipV[i] > 0.5 && s > far) {
        far = s;
        corner = pos(i);
      }
    }
    if (!corner) continue;
    const offset = (p: V3, r: number, u: number, f: number): V3 => [0, 1, 2].map((k) => p[k] + right[k] * r * side + up[k] * u + front[k] * f) as V3;
    const a = offset(nose, 0.019, -0.008, 0);
    const b = offset(corner, 0.009, -0.008, 0);
    const mid = offset([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], 0.007, 0, 0);
    const at: V3[] = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      at.push([0, 1, 2].map((c) => (1 - t) * (1 - t) * a[c] + 2 * t * (1 - t) * mid[c] + t * t * b[c]) as V3);
    }
    folds.push({ side, at });
  }
  for (let i = 0; i < ws * ws; i++) {
    if (wr.tri[i] < 0) continue;
    wvalid[i] = 1;
    if (!onSkin(I[wr.tri[i] * 3])) continue;
    const p = posW(i);
    const q = sub(p, eyeMid);
    const brow = atW(squash.brow, i);
    const squint = atW(squash.squint, i);
    const smile = atW(squash.smile, i);
    mask.set([brow, squint, smile, 1], i * 4);
    let hh = 0;
    // Forehead: horizontal lines a little under a centimetre apart, gently wavy.
    const fy = dot(q, up) / 0.0085 + 0.35 * Math.sin(dot(q, right) / 0.021);
    const fd = 0.7 + 0.3 * Math.sin(dot(q, right) / 0.013 + 1.7);
    hh -= 0.00035 * smooth(0.08, 0.35, brow) * smooth(0.012, 0.022, dot(q, up)) * Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * fy), 3) * fd;
    // Crow's feet: a fan of fine lines from the outer eye corner.
    if (corners.length) {
      const side = dot(q, right) >= 0 ? 1 : -1;
      const corner = corners.find((c) => Math.sign(dot(sub(c, eyeMid), right)) === side) ?? corners[0];
      const cq = sub(p, corner);
      const out = dot(cq, right) * side;
      const vert = dot(cq, up);
      const rad = Math.hypot(out, vert);
      const th = Math.atan2(vert, Math.max(out, 1e-4));
      const phase = th / 0.16 + 0.25 * Math.sin(rad / 0.005);
      const fan = smooth(0.004, 0.009, rad) * (1 - smooth(0.026, 0.038, rad)) * smooth(-0.002, 0.004, out);
      hh -= 0.0002 * smooth(0.08, 0.35, squint) * fan * Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * phase), 4);
    }
    // The fold from the side of the nose to past the mouth corner, where the smile bunches the cheek.
    for (const f of folds) {
      if (Math.sign(dot(q, right)) !== f.side) continue;
      let best = Infinity;
      let along = 0;
      const px = dot(p, right);
      const py = dot(p, up);
      for (let k = 0; k < 24; k++) {
        const ax = dot(f.at[k], right);
        const ay = dot(f.at[k], up);
        const ex = dot(f.at[k + 1], right) - ax;
        const ey = dot(f.at[k + 1], up) - ay;
        const t = clamp01(((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey || 1));
        const d = Math.hypot(px - ax - ex * t, py - ay - ey * t);
        if (d < best) {
          best = d;
          along = (k + t) / 24;
        }
      }
      hh -= 0.0011 * Math.exp(-((best / 0.0032) ** 2)) * smooth(0, 0.2, along) * (1 - smooth(0.75, 1, along)) * smooth(0.05, 0.3, smile);
    }
    h[i] = hh;
  }
  dilate(h, 1, wvalid, ws, 4);
  const wn = new Float32Array(ws * ws * 4);
  for (let y = 0; y < ws; y++)
    for (let x = 0; x < ws; x++) {
      const i = y * ws + x;
      wn.set([0.5, 0.5, 1, 1], i * 4);
      const t = wr.tri[i];
      if (t < 0) continue;
      const ok = (j: number) => j >= 0 && j < ws * ws && wvalid[j];
      const hx0 = x > 0 && ok(i - 1) ? h[i - 1] : h[i];
      const hx1 = x < ws - 1 && ok(i + 1) ? h[i + 1] : h[i];
      const hy0 = y > 0 && ok(i - ws) ? h[i - ws] : h[i];
      const hy1 = y < ws - 1 && ok(i + ws) ? h[i + ws] : h[i];
      const mu = Math.max(metric[t * 2] / ws, 1e-7);
      const mv = Math.max(metric[t * 2 + 1] / ws, 1e-7);
      const su = (hx1 - hx0) / (2 * mu);
      const sv = (hy1 - hy0) / (2 * mv);
      const nn = unit([-su, sv, 1]);
      wn.set([nn[0] * 0.5 + 0.5, nn[1] * 0.5 + 0.5, nn[2] * 0.5 + 0.5, 1], i * 4);
    }
  dilate(mask, 4, wvalid, ws, 8);

  // The colour map with enamel-white teeth, pink gums and a tongue, keeping the map's own shading.
  let color: Rgba | undefined;
  if (o.color) {
    const c = o.color;
    if (c.width !== c.height) throw new Error("skinMaps: the colour map must be square");
    const out = Uint8Array.from(c.data);
    const cr = raster(head, c.width, (t) => inside[I[t * 3]] > 0);
    const mean = new Map<number, number>();
    const count = new Map<number, number>();
    for (let i = 0; i < c.width * c.width; i++) {
      const t = cr.tri[i];
      if (t < 0) continue;
      const p = partOf[I[t * 3]];
      mean.set(p, (mean.get(p) ?? 0) + luma([c.data[i * 4], c.data[i * 4 + 1], c.data[i * 4 + 2]]));
      count.set(p, (count.get(p) ?? 0) + 1);
    }
    const paint: Record<string, V3> = { teeth: [224, 208, 182], gums: [198, 108, 110], tongue: [190, 96, 100] };
    for (let i = 0; i < c.width * c.width; i++) {
      const t = cr.tri[i];
      if (t < 0) continue;
      const p = partOf[I[t * 3]];
      const k = parts[p].kind;
      const base = paint[k];
      if (!base) continue;
      const rel = Math.min(1.25, Math.max(k === "teeth" ? 0.15 : 0.5, luma([c.data[i * 4], c.data[i * 4 + 1], c.data[i * 4 + 2]]) / Math.max((mean.get(p) ?? 1) / (count.get(p) ?? 1), 1)));
      const x = i % c.width;
      const y = Math.floor(i / c.width);
      const grain = k === "tongue" ? 0.94 + 0.08 * hash2(x >> 1, y >> 1) : 1;
      const shade = (k === "teeth" ? 0.25 + 0.75 * rel : 0.82 + 0.18 * rel) * grain;
      for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = Math.max(0, Math.min(255, Math.round(base[ch] * shade)));
    }
    // Carry the new colours a few texels past the islands so filtering at their edges doesn't pull in the old ones.
    const all = raster(head, c.width, () => true);
    const done = new Uint8Array(c.width * c.width);
    const px = new Float32Array(c.width * c.width * 3);
    for (let i = 0; i < c.width * c.width; i++) {
      done[i] = all.tri[i] >= 0 ? 1 : 0;
      for (let ch = 0; ch < 3; ch++) px[i * 3 + ch] = out[i * 4 + ch];
    }
    dilate(px, 3, done, c.width, 6);
    for (let i = 0; i < c.width * c.width; i++) {
      if (all.tri[i] >= 0) continue;
      for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = Math.round(px[i * 3 + ch]);
    }
    color = { width: c.width, height: c.height, data: out };
  }

  const count = (k: string) => parts.filter((p) => p.kind === k).length;
  return {
    regions: toRgba(regions, size),
    shape: toRgba(shape, size),
    wrinkles: toRgba(wn, ws),
    mask: toRgba(mask, ws),
    color,
    lips: { angle, crease_scale: Math.round(lipScale / CREASE_GAP) },
    pores: { scale: Math.round(faceScale / (32 * PORE_GAP)) },
    found: { mouth, eyes, nose, teeth: count("teeth"), tongue: count("tongue"), gums: count("gums") },
  };
}

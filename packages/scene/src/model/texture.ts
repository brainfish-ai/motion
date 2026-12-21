// Small procedural detail textures and a dependency-free PNG writer (stored deflate blocks), so a
// scene can carry fabric weave, skin pores, paint flake, brushed metal or stone grain as `textures`
// without image files. Colour tiles are near-white multipliers: the material's own `color` keeps the
// hue and the map breaks up the flat shading. Normal and roughness tiles come from the same relief.
import type { Color, Material, Texture, Vec2 } from "../generated.ts";
import { base64 } from "./glb.ts";
import { hash } from "./vec.ts";

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Encode 8-bit RGB pixels (row-major, 3 bytes each) as a PNG. */
export const pngRgb = (width: number, height: number, rgb: Uint8Array): Uint8Array => png(width, height, 3, rgb);

/**
 * Encode 8-bit RGBA pixels (row-major, 4 bytes each) as a PNG. `deflate` (zlib format, e.g. Node's
 * `zlib.deflateSync`) compresses it; without one the data is stored as is.
 */
export const pngRgba = (width: number, height: number, rgba: Uint8Array, deflate?: (raw: Uint8Array) => Uint8Array): Uint8Array =>
  png(width, height, 4, rgba, deflate);

function png(width: number, height: number, channels: 3 | 4, px: Uint8Array, deflate?: (raw: Uint8Array) => Uint8Array): Uint8Array {
  const row = width * channels;
  const raw = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) raw.set(px.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  const z = deflate ? deflate(raw) : stored(raw);
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = 8;
  head[9] = channels === 4 ? 6 : 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", z), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function stored(raw: Uint8Array): Uint8Array {
  const blocks = Math.ceil(raw.length / 65535);
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  z[0] = 0x78;
  z[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const chunk = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
    z[o++] = i === blocks - 1 ? 1 : 0;
    z[o++] = chunk.length & 0xff;
    z[o++] = chunk.length >> 8;
    z[o++] = ~chunk.length & 0xff;
    z[o++] = (~chunk.length >> 8) & 0xff;
    z.set(chunk, o);
    o += chunk.length;
  }
  let a = 1;
  let b = 0;
  for (let i = 0; i < raw.length; i++) {
    a = (a + raw[i]) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(z.buffer).setUint32(o, ((b << 16) | a) >>> 0);
  return z;
}

export const pngDataUri = (png: Uint8Array): string => `data:image/png;base64,${base64(png)}`;

/** Periodic value noise in 0..1 (tiles every `period` cells across, `periodY` down). */
function pnoise(x: number, y: number, period: number, seed: number, periodY = period): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash(((i % period) + period) % period, ((j % periodY) + periodY) % periodY, seed);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}

export type DetailKind = "weave" | "pores" | "flake" | "grain" | "brushed" | "stone";

export interface DetailOptions {
  /** Tile size in pixels (default 64). */
  size?: number;
  /** Strength, 0..1 (default 0.5): how far the tile departs from white, and how deep its relief is. */
  strength?: number;
  seed?: number;
}

/** Round pits on a jittered `cells` x `cells` grid that wraps, 0 (none) to 1 (pit centre). */
function pits(u: number, v: number, cells: number, seed: number): number {
  const cx = Math.floor(u * cells);
  const cy = Math.floor(v * cells);
  let out = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const gx = (((cx + i) % cells) + cells) % cells;
      const gy = (((cy + j) % cells) + cells) % cells;
      if (hash(gx, gy, seed) < 0.65) continue;
      const px = (cx + i + 0.2 + 0.6 * hash(gx, gy, seed + 1)) / cells;
      const py = (cy + j + 0.2 + 0.6 * hash(gx, gy, seed + 2)) / cells;
      const r = (0.12 + 0.22 * hash(gx, gy, seed + 3)) / cells;
      const d = Math.hypot(u - px, v - py) / r;
      if (d < 1) out = Math.max(out, 1 - d * d);
    }
  return out;
}

/** One texel of a detail tile: colour multiplier `tone` (1 = white), relief `height` and roughness multiplier `rough`, each about 0..1. */
interface Texel {
  tone: number;
  height: number;
  rough: number;
}

function texel(kind: DetailKind, x: number, y: number, n: number, seed: number): Texel {
  const u = x / n;
  const v = y / n;
  if (kind === "brushed") {
    // Grooves run along +U: two cells down the tile per 2-3 pixels, a few cells across, so
    // each line is long, thin and varies in depth along its length.
    const rows = Math.max(4, Math.round(n / 2));
    const fine = pnoise(u * 3, v * rows, 3, seed, rows);
    const coarse = pnoise(u * 6 + 11, v * (rows / 4), 6, seed + 1, Math.max(1, rows / 4));
    const scratch = hash(0, y, seed + 2) > 0.92 ? 1 : 0;
    const height = 0.7 * fine + 0.2 * coarse + 0.1 * scratch;
    const sheen = pnoise(u * 2 + 5, v * (rows / 8), 2, seed + 3, Math.max(1, rows / 8));
    return { tone: 0.9 + 0.12 * height, height, rough: 0.75 + 0.25 * sheen };
  }
  if (kind === "stone") {
    // Limestone: soft mottling, a sprinkle of small round pits and a few pale shell fragments.
    const fbm =
      0.5 * pnoise(u * 4, v * 4, 4, seed) + 0.3 * pnoise(u * 8 + 3, v * 8 + 1, 8, seed + 1) + 0.2 * pnoise(u * 16 + 7, v * 16 + 5, 16, seed + 2);
    const pit = pits(u, v, Math.max(4, Math.round(n / 6)), seed + 3);
    const fleck = hash(x, y, seed + 4);
    const grit = fleck - 0.5;
    const shell = fleck > 0.985 ? 1 : 0;
    const height = Math.max(0, Math.min(1, 0.55 + 0.5 * (fbm - 0.5) + 0.08 * grit - 0.55 * pit));
    return { tone: 0.84 + 0.22 * fbm - 0.3 * pit + 0.06 * grit + 0.1 * shell, height, rough: 0.86 + 0.14 * Math.max(fbm, pit) };
  }
  let t = 1; // 1 = white
  if (kind === "weave") {
    const cells = 8;
    const cx = Math.floor(u * cells);
    const cy = Math.floor(v * cells);
    const warp = (cx + cy) % 2 === 0;
    const fx = (u * cells) % 1;
    const fy = (v * cells) % 1;
    const thread = warp ? Math.sin(Math.PI * fx) : Math.sin(Math.PI * fy);
    t = 0.55 + 0.45 * thread * (warp ? 1 : 0.9) + (pnoise(x / 3, y / 3, n / 3, seed) - 0.5) * 0.15;
  } else if (kind === "pores") {
    const p = pnoise(u * 16, v * 16, 16, seed);
    const q = pnoise(u * 32 + 7, v * 32 + 3, 32, seed + 1);
    t = 1 - Math.max(0, p - 0.6) * 1.0 - Math.max(0, q - 0.68) * 0.7;
  } else if (kind === "flake") {
    const h = hash(x, y, seed);
    t = h > 0.965 ? 1 : 0.86 + (pnoise(u * 8, v * 8, 8, seed) - 0.5) * 0.12;
    if (h > 0.965) t = 1.12;
    return { tone: t, height: t, rough: h > 0.965 ? 0.55 : 1 };
  } else {
    t = 0.7 + 0.3 * pnoise(u * 4, v * 48, 48, seed) + (pnoise(u * 16, v * 16, 16, seed + 3) - 0.5) * 0.2;
  }
  return { tone: t, height: t, rough: 0.85 + 0.15 * Math.max(0, Math.min(1, t)) };
}

const tileSize = (o: DetailOptions): number => Math.max(8, Math.round(o.size ?? 64));
const amount = (o: DetailOptions): number => Math.max(0, Math.min(1, o.strength ?? 0.5));
const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

function texels(kind: DetailKind, n: number, seed: number): Texel[] {
  const out: Texel[] = new Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] = texel(kind, x, y, n, seed);
  return out;
}

function colorTile(kind: DetailKind, n: number, s: number, tx: Texel[]): string {
  const px = new Uint8Array(n * n * 3);
  for (let k = 0; k < n * n; k++) {
    const g = byte(1 - (1 - Math.min(1.1, tx[k].tone)) * s);
    const i = k * 3;
    // Pores read a touch warm.
    px[i] = kind === "pores" ? Math.min(255, g + 6) : g;
    px[i + 1] = g;
    px[i + 2] = kind === "pores" ? Math.max(0, g - 4) : g;
  }
  return pngDataUri(pngRgb(n, n, px));
}

/**
 * A seamless detail tile as a PNG data URI for `scene.textures`:
 * `weave` (over/under threads: cloth), `pores` (fine speckle: skin), `flake` (sparse sparkles: metallic
 * paint), `grain` (stretched noise: leather, wood), `brushed` (long fine lines along U: brushed or anodised
 * metal), `stone` (mottling, pits and pale flecks: limestone, sandstone, concrete). Map it with `repeat` so
 * one tile covers a few centimetres (meshes with `uv: "box"` have 1 uv unit per metre). {@link detailMaps}
 * adds the matching normal and roughness tiles.
 */
export function detailTexture(kind: DetailKind, o: DetailOptions = {}): string {
  const n = tileSize(o);
  return colorTile(kind, n, amount(o), texels(kind, n, o.seed ?? 1));
}

/** The three tiles of one detail kind, as PNG data URIs for `scene.textures`. */
export interface DetailMaps {
  /** Near-white colour multiplier for `map`. */
  color: string;
  /** Tangent-space normal map (+Y green) for `normal_map`. */
  normal: string;
  /** Packed metal/rough map for `metallic_roughness_map`: green scales `roughness`, blue keeps `metalness`. */
  roughness: string;
}

/**
 * Colour, normal and roughness tiles of one {@link DetailKind} from the same relief, so the
 * highlights break up exactly where the colour does. All three tile seamlessly; map them with the
 * same `repeat` (or use {@link detailMaterial}, which does).
 */
export function detailMaps(kind: DetailKind, o: DetailOptions = {}): DetailMaps {
  const n = tileSize(o);
  const s = amount(o);
  const tx = texels(kind, n, o.seed ?? 1);
  const h = (x: number, y: number) => tx[((y + n) % n) * n + ((x + n) % n)].height;
  const bump = 6 * s;
  const nrm = new Uint8Array(n * n * 3);
  const mr = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // Image rows run down while tangent +Y runs up, hence the flipped sign on dy.
      const dx = (h(x + 1, y) - h(x - 1, y)) * 0.5 * bump;
      const dy = (h(x, y + 1) - h(x, y - 1)) * 0.5 * bump;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 3;
      nrm[i] = byte((-dx / len) * 0.5 + 0.5);
      nrm[i + 1] = byte((dy / len) * 0.5 + 0.5);
      nrm[i + 2] = byte((1 / len) * 0.5 + 0.5);
      mr[i] = 255;
      mr[i + 1] = byte(1 - (1 - Math.min(1, tx[y * n + x].rough)) * s * 2);
      mr[i + 2] = 255;
    }
  return { color: colorTile(kind, n, s, tx), normal: pngDataUri(pngRgb(n, n, nrm)), roughness: pngDataUri(pngRgb(n, n, mr)) };
}

export interface DetailMaterialOptions extends DetailOptions {
  /** Prefix of the texture names it adds (default: the kind): `<id>_color`, `<id>_normal`, `<id>_rough`. */
  id?: string;
  color?: Color;
  roughness?: number;
  metalness?: number;
  /** Tiles across U and V (default per kind: `brushed` [6, 6], `stone` [3, 3], others [4, 4]). */
  repeat?: Vec2;
  /** Map rotation in degrees: turns the brushing direction of `brushed`. */
  rotation?: number;
  /** Strength of the normal map, 0..10 (default per kind). */
  normalScale?: number;
}

/** A material and the textures it maps, ready to spread into a scene. */
export interface DetailMaterial {
  textures: Record<string, Texture>;
  material: Material;
}

const DETAIL_LOOKS: Record<DetailKind, { color: Color; roughness: number; metalness: number; normalScale: number; repeat: Vec2 }> = {
  brushed: { color: "#a9afb6", roughness: 0.42, metalness: 1, normalScale: 0.35, repeat: [6, 6] },
  stone: { color: "#d6cdbb", roughness: 0.9, metalness: 0, normalScale: 1, repeat: [3, 3] },
  weave: { color: "#8d8a84", roughness: 0.85, metalness: 0, normalScale: 0.8, repeat: [4, 4] },
  pores: { color: "#c99b84", roughness: 0.55, metalness: 0, normalScale: 0.4, repeat: [4, 4] },
  flake: { color: "#7d1d24", roughness: 0.35, metalness: 0.5, normalScale: 0.2, repeat: [4, 4] },
  grain: { color: "#6b4a33", roughness: 0.6, metalness: 0, normalScale: 0.6, repeat: [4, 4] },
};

/**
 * A finished material from a {@link DetailKind}: colour, normal and roughness tiles plus the
 * material that maps them, tuned per kind. `brushed` is anodised aluminium (pass a `color`
 * such as `"#2d4f7c"` for a dyed finish), `stone` is matte limestone.
 *
 * ```ts
 * const shell = detailMaterial("brushed", { id: "shell", color: "#3a3f47" });
 * defineScene({ textures: shell.textures, materials: { shell: shell.material }, ... });
 * ```
 */
export function detailMaterial(kind: DetailKind, o: DetailMaterialOptions = {}): DetailMaterial {
  const look = DETAIL_LOOKS[kind];
  const id = o.id ?? kind;
  const maps = detailMaps(kind, o);
  const at = (texture: string) => ({ texture, repeat: o.repeat ?? look.repeat, ...(o.rotation ? { rotation: o.rotation } : {}) });
  return {
    textures: { [`${id}_color`]: { src: maps.color }, [`${id}_normal`]: { src: maps.normal }, [`${id}_rough`]: { src: maps.roughness } },
    material: {
      color: o.color ?? look.color,
      roughness: o.roughness ?? look.roughness,
      metalness: o.metalness ?? look.metalness,
      map: at(`${id}_color`),
      normal_map: at(`${id}_normal`),
      normal_scale: o.normalScale ?? look.normalScale,
      metallic_roughness_map: at(`${id}_rough`),
    },
  };
}

// Small procedural detail textures and a dependency-free PNG writer (stored deflate blocks), so a
// scene can carry fabric weave, skin pores or paint flake as `textures` + `map` without any engine
// support beyond base-colour maps. Tiles are near-white multipliers: the material's own `color`
// keeps the hue and the map breaks up the flat shading.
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

/** Periodic value noise in 0..1 (tiles every `period` cells). */
function pnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}

export type DetailKind = "weave" | "pores" | "flake" | "grain";

export interface DetailOptions {
  /** Tile size in pixels (default 64). */
  size?: number;
  /** Strength, 0..1 (default 0.5): how far the tile departs from white. */
  strength?: number;
  seed?: number;
}

/**
 * A seamless detail tile as a PNG data URI for `scene.textures`:
 * `weave` (over/under threads: cloth), `pores` (fine speckle: skin), `flake` (sparse sparkles: metallic
 * paint), `grain` (stretched noise: leather, wood). Map it with `repeat` so one tile covers a few centimetres
 * (meshes with `uv: "box"` have 1 uv unit per metre).
 */
export function detailTexture(kind: DetailKind, o: DetailOptions = {}): string {
  const n = o.size ?? 64;
  const s = Math.max(0, Math.min(1, o.strength ?? 0.5));
  const seed = o.seed ?? 1;
  const px = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let t = 1; // 1 = white
      if (kind === "weave") {
        const cells = 8;
        const cx = Math.floor((x / n) * cells);
        const cy = Math.floor((y / n) * cells);
        const warp = (cx + cy) % 2 === 0;
        const fx = ((x / n) * cells) % 1;
        const fy = ((y / n) * cells) % 1;
        const thread = warp ? Math.sin(Math.PI * fx) : Math.sin(Math.PI * fy);
        t = 0.55 + 0.45 * thread * (warp ? 1 : 0.9) + (pnoise(x / 3, y / 3, n / 3, seed) - 0.5) * 0.15;
      } else if (kind === "pores") {
        const p = pnoise((x / n) * 16, (y / n) * 16, 16, seed);
        const q = pnoise((x / n) * 32 + 7, (y / n) * 32 + 3, 32, seed + 1);
        t = 1 - Math.max(0, p - 0.6) * 1.0 - Math.max(0, q - 0.68) * 0.7;
      } else if (kind === "flake") {
        const h = hash(x, y, seed);
        t = h > 0.965 ? 1 : 0.86 + (pnoise((x / n) * 8, (y / n) * 8, 8, seed) - 0.5) * 0.12;
        if (h > 0.965) t = 1.12;
      } else {
        t = 0.7 + 0.3 * pnoise((x / n) * 4, (y / n) * 48, 48, seed) + (pnoise((x / n) * 16, (y / n) * 16, 16, seed + 3) - 0.5) * 0.2;
      }
      const v = 1 - (1 - Math.min(1.1, t)) * s;
      const g = Math.max(0, Math.min(255, Math.round(v * 255)));
      const i = (y * n + x) * 3;
      // Pores read a touch warm.
      px[i] = kind === "pores" ? Math.min(255, g + 6) : g;
      px[i + 1] = g;
      px[i + 2] = kind === "pores" ? Math.max(0, g - 4) : g;
    }
  return pngDataUri(pngRgb(n, n, px));
}

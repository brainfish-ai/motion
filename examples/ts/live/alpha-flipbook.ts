/**
 * HAND-AUTHORED live example for the docs (Textures: alpha maps and flipbooks).
 *
 * Three textures painted in code (no image files):
 * - a lace doily: a plain colour `map` with a separate greyscale `alpha_map`
 *   that cuts the holes. The slider patches `alpha_cutoff`: 0 blends the
 *   mask's soft edges, higher values cut them crisply.
 * - a candle flame: a 4 x 4 colour sprite sheet and a matching greyscale
 *   mask, both `flipbook` by time at 12 fps. The mask is the `alpha_map`, with
 *   no `alpha_cutoff`, so its soft edge blends.
 * - a scoreboard digit: a 5 x 2 sheet of the digits 0 to 9, `flipbook` by
 *   index. The slider patches `/materials/digit/map/flipbook/frame`.
 *
 * Drag to orbit.
 */
import { deflateSync } from "node:zlib";
import { defineScene, flipbook } from "@motion-sdk/scene";

// ------------------------------------------------------------ tiny PNG writer
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** RGB pixels from `fn(x, y)` (0..1 per channel) as a compressed PNG data URI. */
function png(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): string {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = Math.round(Math.max(0, Math.min(1, c[k])) * 255);
    }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())];
  const bytes = Buffer.concat(parts);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const grey = (v: number): [number, number, number] => [v, v, v];

// ------------------------------------------------------------ lace
const LACE = 256;
const laceMask = png(LACE, LACE, (px, py) => {
  const x = (px + 0.5) / LACE - 0.5, y = (py + 0.5) / LACE - 0.5;
  const r = Math.hypot(x, y) * 2, a = Math.atan2(y, x);
  const scallop = 0.92 + 0.05 * Math.cos(a * 16);
  let v = smooth(scallop, scallop - 0.03, r);
  // Rings of round holes, offset ring to ring, and a petal rosette in the middle.
  for (const [ring, count, size] of [[0.78, 32, 0.035], [0.6, 24, 0.045], [0.42, 16, 0.05]] as const) {
    const cell = (a / (Math.PI * 2)) * count + (ring === 0.6 ? 0.5 : 0);
    const da = (cell - Math.round(cell)) * ((Math.PI * 2) / count) * ring;
    v *= smooth(size * 0.7, size, Math.hypot(da, r - ring));
  }
  const petal = 0.22 * (0.6 + 0.4 * Math.abs(Math.cos(a * 4)));
  v *= 1 - smooth(petal - 0.02, petal, r) * smooth(0.1, 0.12, r) * (1 - smooth(0.24, 0.26, r));
  return grey(v);
});
const laceColour = png(32, 32, (x, y) => [0.97 - y * 0.002, 0.93 - y * 0.003, 0.86 - y * 0.004]);

// ------------------------------------------------------------ flame (4 x 4 frames)
const F = 64;
const flameAt = (px: number, py: number): number => {
  const fx = Math.floor(px / F), fy = Math.floor(py / F);
  const t = ((fy * 4 + fx) / 16) * Math.PI * 2;
  const x = ((px % F) + 0.5) / F - 0.5, y = 1 - ((py % F) + 0.5) / F;
  // A teardrop: round at the bottom, pointed at the flickering tip, swaying more toward it.
  const h = 0.8 + 0.1 * Math.sin(t * 2) + 0.04 * Math.sin(t * 3 + 1);
  const s = Math.min(1, Math.max(0, (y - 0.06) / h));
  const width = 0.17 * Math.sin(Math.PI * s ** 0.55) * (1 + 0.08 * Math.sin(t + 2));
  const sway = 0.05 * Math.sin(t + s * 4) * s * s;
  if (width < 0.004 || y < 0.06) return 0;
  return smooth(width, width * 0.4, Math.abs(x - sway));
};
const flameColour = png(F * 4, F * 4, (px, py) => {
  const y = 1 - ((py % F) + 0.5) / F;
  const core = flameAt(px, py) ** 3;
  return [1, 0.42 + 0.5 * core * (1 - y * 0.6), 0.1 + 0.7 * core * core * (1 - y)];
});
const flameMask = png(F * 4, F * 4, (x, y) => grey(flameAt(x, y)));

// ------------------------------------------------------------ digits (5 x 2 frames)
const DW = 64, DH = 96;
const SEGMENTS = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
const segment = (s: string, x: number, y: number): number => {
  // 0..1 cell coordinates, y down. Horizontal bars a, g, d; verticals f, b, e, c.
  const bar = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = x1 - x0, dy = y1 - y0;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
    return smooth(0.06, 0.045, Math.hypot(x - x0 - dx * t, (y - y0 - dy * t) * 0.67));
  };
  const L = 0.25, R = 0.75, T = 0.14, M = 0.5, B = 0.86;
  const at: Record<string, [number, number, number, number]> = {
    a: [L + 0.06, T, R - 0.06, T], g: [L + 0.06, M, R - 0.06, M], d: [L + 0.06, B, R - 0.06, B],
    f: [L, T + 0.05, L, M - 0.05], b: [R, T + 0.05, R, M - 0.05], e: [L, M + 0.05, L, B - 0.05], c: [R, M + 0.05, R, B - 0.05],
  };
  return at[s] ? bar(...at[s]) : 0;
};
const digits = png(DW * 5, DH * 2, (px, py) => {
  const n = Math.floor(py / DH) * 5 + Math.floor(px / DW);
  const x = ((px % DW) + 0.5) / DW, y = ((py % DH) + 0.5) / DH;
  let on = 0, off = 0;
  for (const s of "abcdefg") (SEGMENTS[n].includes(s) ? (v: number) => (on = Math.max(on, v)) : (v: number) => (off = Math.max(off, v)))(segment(s, x, y));
  const bg: [number, number, number] = [0.05, 0.05, 0.06];
  return [bg[0] + off * 0.06 + on * 1.0, bg[1] + off * 0.04 + on * 0.62, bg[2] + off * 0.02 + on * 0.16];
});

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 1.1, 4.4], target: [0, 0.75, 0], fov: 34 },
  environment: { background: { radial_gradient: { inner: "#2a2420", outer: "#0f0c0a" } }, reflections: "studio" },
  lighting: { rig: "studio_soft", rig_intensity: 0.7, lights: { candle: { point: { position: [0, 0.78, 0.12], color: "#ffb35c", intensity: 0.8, range: 3 } } } },
  textures: {
    lace_mask: { src: laceMask, size: 512 },
    lace: { src: laceColour, size: 64 },
    flame: { src: flameColour, size: 256 },
    flame_mask: { src: flameMask, size: 256 },
    digits: { src: digits, size: 512 },
  },
  materials: {
    lace: { color: "#ffffff", map: { texture: "lace" }, alpha_map: { texture: "lace_mask" }, alpha_cutoff: 0.5, double_sided: true, roughness: 0.9, sheen: 0.6 },
    flame: { color: "#ffffff", unlit: true, map: flipbook("flame", 4, 4, { fps: 12 }), alpha_map: flipbook("flame_mask", 4, 4, { fps: 12 }) },
    digit: { color: "#ffffff", unlit: true, map: flipbook("digits", 5, 2, { by: "index", frame: 7 }) },
    wax: { color: "#f3e7d3", roughness: 0.6, sheen: 0.4 },
    wood: { color: "#5a3a24", roughness: 0.7, clearcoat: 0.5, clearcoat_roughness: 0.3 },
    case: { color: "#1b1d22", roughness: 0.4 },
  },
  nodes: {
    shelf: { transform: { position: [0, -0.05, 0] }, mesh: { geometry: { rounded_box: { size: [3.6, 0.1, 1.1], radius: 0.03 } }, material: "wood" } },
    lace: { transform: { position: [-1.15, 0.62, 0], rotation: [0, 18, 0] }, mesh: { geometry: { plane: { size: [1.1, 1.1] } }, material: "lace" } },
    candle: { transform: { position: [0, 0.25, 0] }, mesh: { geometry: { cylinder: { radius: 0.09, height: 0.5 } }, material: "wax" } },
    flame: { transform: { position: [0, 0.76, 0] }, mesh: { geometry: { plane: { size: [0.42, 0.58] } }, material: "flame", cast_shadows: false } },
    case: { transform: { position: [1.15, 0.5, 0], rotation: [0, -18, 0] }, mesh: { geometry: { rounded_box: { size: [0.62, 0.86, 0.16], radius: 0.04 } }, material: "case" } },
    digit: { parent: "case", transform: { position: [0, 0, 0.081] }, mesh: { geometry: { plane: { size: [0.5, 0.75] } }, material: "digit", cast_shadows: false } },
  },
  timeline: { duration: 8 },
  post: { tone_mapping: "agx", msaa: 4, bloom: 0.7, bloom_radius: 0.5, bloom_threshold: 0.9 },
});

/** Sliders and orbit (apps/docs/lib/live.ts). */
export const live = {
  hint: "Drag to orbit. The sliders patch the lace's alpha_cutoff and the digit's flipbook frame.",
  orbit: { position: [0, 1.1, 4.4] as [number, number, number], target: [0, 0.6, 0] as [number, number, number], fov: 34, minDistance: 1.6, maxDistance: 8, maxPolar: 90 },
  controls: [
    { kind: "range", label: "alpha_cutoff", path: "/materials/lace/alpha_cutoff", min: 0, max: 0.95, step: 0.01, value: 0.5 },
    { kind: "range", label: "digit frame", path: "/materials/digit/map/flipbook/frame", min: 0, max: 9, step: 1, value: 7 },
  ],
};

export default scene;

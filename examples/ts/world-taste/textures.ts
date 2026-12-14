/**
 * Pure-TS procedural PNG atlases (zero DOM / zero wasm bytes).
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak):
 * - conifer needle spray & broadleaf cluster leaf textures (exact world-taste trees.js)
 * - warped-grid terrain albedo + far forest canopy paint (exact world-taste terrain.js)
 */
import { pngDataUri, pngRgb, pngRgba } from "@motion-sdk/scene/model";
import { clamp, forestAt, heightAt, LAKE, lin, normalAt, Rng, smoothstep, worldNoise } from "./core.ts";

function drawLine(
  rgba: Uint8Array,
  size: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  v: number,
  halfW: number,
) {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - halfW - 1));
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + halfW + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - halfW - 1));
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + halfW + 1));
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  const g = Math.round(clamp(v, 0, 255));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = clamp(((x - x0) * dx + (y - y0) * dy) / len2, 0, 1);
      const px = x0 + dx * t - x;
      const py = y0 + dy * t - y;
      const d = Math.hypot(px, py);
      if (d > halfW + 0.8) continue;
      const a = clamp(1 - (d - halfW + 0.2), 0, 1);
      const idx = (y * size + x) * 4;
      const prevA = rgba[idx + 3] / 255;
      const outA = a + prevA * (1 - a);
      if (outA > 0) {
        const w = a / outA;
        rgba[idx] = Math.round(g * w + rgba[idx] * (1 - w));
        rgba[idx + 1] = Math.round(g * w + rgba[idx + 1] * (1 - w));
        rgba[idx + 2] = Math.round(g * w + rgba[idx + 2] * (1 - w));
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }
}

function drawEllipse(
  rgba: Uint8Array,
  size: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  v: number,
) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const reach = Math.max(rx, ry) + 1.5;
  const minX = Math.max(0, Math.floor(cx - reach));
  const maxX = Math.min(size - 1, Math.ceil(cx + reach));
  const minY = Math.max(0, Math.floor(cy - reach));
  const maxY = Math.min(size - 1, Math.ceil(cy + reach));
  const g = Math.round(clamp(v, 0, 255));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const lx = (dx * c + dy * s) / rx;
      const ly = (-dx * s + dy * c) / ry;
      const d = Math.hypot(lx, ly);
      if (d > 1.15) continue;
      const a = clamp((1.12 - d) / 0.25, 0, 1);
      const idx = (y * size + x) * 4;
      const prevA = rgba[idx + 3] / 255;
      const outA = a + prevA * (1 - a);
      if (outA > 0) {
        const w = a / outA;
        rgba[idx] = Math.round(g * w + rgba[idx] * (1 - w));
        rgba[idx + 1] = Math.round(g * w + rgba[idx + 1] * (1 - w));
        rgba[idx + 2] = Math.round(g * w + rgba[idx + 2] * (1 - w));
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }
}

/** Procedural leaf atlas (conifer needle spray or broadleaf cluster) matching world-taste trees.js. */
export function leafAtlasDataUri(kind: "conifer" | "broadleaf", seed: number, size = 256): string {
  const rgba = new Uint8Array(size * size * 4);
  const rng = new Rng(seed);
  if (kind === "conifer") {
    for (let t = 0; t < 9; t++) {
      const ox = size * (0.15 + rng.next() * 0.7);
      const oy = size * (0.08 + rng.next() * 0.25);
      const ang = Math.PI / 2 + (rng.next() - 0.5) * 0.9;
      const len = size * (0.45 + rng.next() * 0.35);
      for (let i = 0; i < 70; i++) {
        const f = i / 70;
        const px = ox + Math.cos(ang) * len * f;
        const py = oy + Math.sin(ang) * len * f;
        for (const side of [-1, 1]) {
          const a = ang + side * (0.9 + rng.next() * 0.4);
          const l = size * 0.065 * (1 - f * 0.5);
          // Encode target linear shade (0.35..0.85) into sRGB bytes so GPU sRGB decode matches world-taste.
          const v = linToSrgbByte(0.35 + rng.next() * 0.48);
          drawLine(rgba, size, px, py, px + Math.cos(a) * l, py + Math.sin(a) * l, v, size * 0.0042);
        }
      }
    }
  } else {
    for (let i = 0; i < 260; i++) {
      const r = Math.sqrt(rng.next()) * size * 0.42;
      const a = rng.next() * Math.PI * 2;
      const px = size / 2 + Math.cos(a) * r;
      const py = size / 2 + Math.sin(a) * r;
      const v = linToSrgbByte(0.42 + (r / (size * 0.42)) * 0.42 + rng.next() * 0.14);
      const rot = rng.next() * Math.PI * 2;
      drawEllipse(rgba, size, px, py, size * 0.038, size * 0.02, rot, v);
    }
  }
  return pngDataUri(pngRgba(size, size, rgba));
}

const GROUND_PAL = {
  grass: lin(0x6b7a35),
  grassDry: lin(0x9a8a4a),
  grassLush: lin(0x47612a),
  soil: lin(0x6a5238),
  shore: lin(0x5a4a38),
  rock: lin(0x7a7468),
  forest: lin(0x27321f),
};

const linToSrgbByte = (v: number): number => {
  const c = clamp(v, 0, 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
};

/**
 * Baked warped-grid terrain albedo matching world-taste terrain.js vertex colours
 * (grass, dry/lush drift, soil, wet shore, steep rock, and far mountain forest canopy).
 */
export function terrainAlbedoDataUri(
  center: [number, number],
  sizeMeters = 9000,
  detail = 0.08,
  texSize = 256,
): string {
  const rgb = new Uint8Array(texSize * texSize * 3);
  const half = sizeMeters / 2;
  const warp = (u: number) => half * (detail * u + (1 - detail) * u * u * u);
  for (let j = 0; j < texSize; j++) {
    const z = center[1] + warp((j / (texSize - 1)) * 2 - 1);
    for (let i = 0; i < texSize; i++) {
      const x = center[0] + warp((i / (texSize - 1)) * 2 - 1);
      const y = heightAt(x, z);
      const n = normalAt(x, z);
      const slope = 1 - n[1];
      const broad = worldNoise.fbm(x / 180, z / 180, 3);
      const fine = worldNoise.fbm(x / 23, z / 23, 2);
      const rock = smoothstep(0.18, 0.34, slope + fine * 0.06);
      const above = y - LAKE.level;
      const wet = smoothstep(1.4, 0.15, above);
      const shore = smoothstep(3.2, 0.6, above + fine * 0.8);
      const soil = clamp(smoothstep(0.1, 0.2, slope) * (1 - rock) * 0.6 + shore * 0.8, 0, 1);
      const grass = clamp(1 - rock - soil, 0, 1);
      const dry = smoothstep(0.05, 0.35, broad);
      const lush = Math.max(smoothstep(-0.1, -0.35, broad), smoothstep(6, 1.5, above) * 0.7);

      let f = clamp(forestAt(x, z, slope), 0, 1) * (1 - rock * 0.6);
      const clump = 0.7 + 0.6 * smoothstep(-0.4, 0.4, worldNoise.fbm(x / 41, z / 41, 3));
      const wetMul = 1 - wet * 0.45;
      const o = (j * texSize + i) * 3;
      for (let c = 0; c < 3; c++) {
        let g = GROUND_PAL.grass[c] + (GROUND_PAL.grassDry[c] - GROUND_PAL.grass[c]) * dry;
        g += (GROUND_PAL.grassLush[c] - g) * lush;
        let col = g * grass + (shore > 0.5 ? GROUND_PAL.shore[c] : GROUND_PAL.soil[c]) * soil + GROUND_PAL.rock[c] * rock;
        col *= 1 + fine * 0.25;
        col += (GROUND_PAL.forest[c] * clump - col) * f;
        col *= wetMul;
        rgb[o + c] = linToSrgbByte(col);
      }
    }
  }
  return pngDataUri(pngRgb(texSize, texSize, rgb));
}

// Finishing for the CPU tracer's output: an edge-aware filter for its noise, and
// the gradient sky it cannot draw itself.

import type { Vec3 } from "../engine/types";
import type { SkyColors } from "./stage";

export interface Lens {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
}

const DECODE = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const encode = (v: number) =>
  Math.round(255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055));

const KERNEL = [1 / 16, 1 / 4, 3 / 8, 1 / 4, 1 / 16];
/** How far apart two guide colours may be (0 to 255, squared) and still count as one surface. */
const GUIDE_SPREAD = 36;

const isSky = (guide: Uint8Array, p: number) => guide[p * 4] === 0 && guide[p * 4 + 1] === 0 && guide[p * 4 + 2] === 0;

/** A lone bright sample, far above every neighbour, is noise rather than light. */
function despeckle(light: Float32Array, width: number, height: number): Float32Array {
  const out = light.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      for (let c = 0; c < 3; c++) {
        let second = 0;
        let first = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const q = Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx));
            const v = light[q * 3 + c]!;
            if (v > first) [first, second] = [v, first];
            else if (v > second) second = v;
          }
        }
        out[p * 3 + c] = Math.min(out[p * 3 + c]!, second * 1.25 + 0.02);
      }
    }
  }
  return out;
}

/**
 * À-trous filtering of the traced light, stopping at the guide's material edges
 * and at strong steps in brightness. `passes` trades noise for softness.
 */
export function denoise(beauty: Uint8Array, guide: Uint8Array, width: number, height: number, passes: number): Uint8Array {
  const count = width * height;
  let light = new Float32Array(count * 3);
  for (let p = 0; p < count; p++) for (let c = 0; c < 3; c++) light[p * 3 + c] = DECODE[beauty[p * 4 + c]!]!;
  if (passes > 0) light = despeckle(light, width, height) as Float32Array<ArrayBuffer>;
  const tone = new Float32Array(count);

  for (let pass = 0; pass < passes; pass++) {
    const step = 1 << pass;
    // Brightness is compared gamma encoded, where noise is even across light and shade.
    for (let p = 0; p < count; p++) tone[p] = Math.sqrt(0.21 * light[p * 3]! + 0.72 * light[p * 3 + 1]! + 0.07 * light[p * 3 + 2]!);
    const sharpness = 1 / (0.48 / (1 + pass));
    const next = new Float32Array(count * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        const g = p * 4;
        const centre = tone[p]!;
        let r = 0;
        let gr = 0;
        let b = 0;
        let total = 0;
        for (let j = 0; j < 5; j++) {
          const qy = y + (j - 2) * step;
          if (qy < 0 || qy >= height) continue;
          for (let i = 0; i < 5; i++) {
            const qx = x + (i - 2) * step;
            if (qx < 0 || qx >= width) continue;
            const q = qy * width + qx;
            const h = q * 4;
            const d0 = guide[g]! - guide[h]!;
            const d1 = guide[g + 1]! - guide[h + 1]!;
            const d2 = guide[g + 2]! - guide[h + 2]!;
            const apart = d0 * d0 + d1 * d1 + d2 * d2;
            if (apart > GUIDE_SPREAD) continue;
            const d = (tone[q]! - centre) * sharpness;
            const weight = (KERNEL[i]! * KERNEL[j]!) / (1 + d * d);
            r += light[q * 3]! * weight;
            gr += light[q * 3 + 1]! * weight;
            b += light[q * 3 + 2]! * weight;
            total += weight;
          }
        }
        next[p * 3] = r / total;
        next[p * 3 + 1] = gr / total;
        next[p * 3 + 2] = b / total;
      }
    }
    light = next;
  }

  const out = new Uint8Array(count * 4);
  for (let p = 0; p < count; p++) {
    for (let c = 0; c < 3; c++) out[p * 4 + c] = encode(light[p * 3 + c]!);
    out[p * 4 + 3] = 255;
  }
  return out;
}

/** Average each 2 × 2 block, in linear light. */
export function halve(image: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array((width / 2) * (height / 2) * 4);
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      const to = (y * (width / 2) + x) * 4;
      const from = (2 * y * width + 2 * x) * 4;
      for (let c = 0; c < 3; c++) {
        const sum =
          DECODE[image[from + c]!]! + DECODE[image[from + 4 + c]!]! + DECODE[image[from + width * 4 + c]!]! + DECODE[image[from + width * 4 + 4 + c]!]!;
        out[to + c] = encode(sum / 4);
      }
      out[to + 3] = 255;
    }
  }
  return out;
}

const normal = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Paint the gradient sky wherever the guide saw nothing, feathered over silhouettes. */
export function paintSky(image: Uint8Array, guide: Uint8Array, width: number, height: number, lens: Lens, sky: SkyColors): void {
  const forward = normal([lens.target[0] - lens.position[0], lens.target[1] - lens.position[1], lens.target[2] - lens.position[2]]);
  const right = normal(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const tan = Math.tan((lens.fov * Math.PI) / 360);
  const rgb = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const here = isSky(guide, p);
      let open = 0;
      let seen = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          seen++;
          if (isSky(guide, p + dy * width + dx)) open++;
        }
      }
      const cover = here ? 1 : (open / seen) * 0.5;
      if (cover === 0) continue;
      const u = (2 * (x + 0.5)) / width - 1;
      const v = 1 - (2 * (y + 0.5)) / height;
      const ray = normal([
        forward[0] + right[0] * u * tan * (width / height) + up[0] * v * tan,
        forward[1] + right[1] * u * tan * (width / height) + up[1] * v * tan,
        forward[2] + right[2] * u * tan * (width / height) + up[2] * v * tan,
      ]);
      const rise = Math.min(1, Math.abs(ray[1]) * 2.4) ** 0.7;
      const near = Math.max(0, ray[0] * sky.sun[0] + ray[1] * sky.sun[1] + ray[2] * sky.sun[2]) ** 12;
      for (let c = 0; c < 3; c++) {
        const far = ray[1] >= 0 ? sky.zenith[c]! : sky.ground[c]!;
        rgb[c] = sky.horizon[c]! * (1 - rise) + far * rise + sky.glow[c]! * near * 0.6;
        image[p * 4 + c] = encode(DECODE[image[p * 4 + c]!]! * (1 - cover) + rgb[c]! * cover);
      }
    }
  }
}

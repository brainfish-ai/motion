// Generates the procedural human hand used by `examples/ts/physics-hand.ts` with `humanHand`
// (`@motion-sdk/scene/kits`): the skinned GLB and its baked maps, all original and MIT-licensed.
//
//   node scripts/gen-human-hand.ts [--size 2048]
//
// Writes `crates/motion-sdk-render/assets/models/human-hand.glb` and `human-hand/*` beside it
// (served at /models/ by the playground and the docs), then prints the joint block the demo keeps
// in `GLTF_JOINTS` and the stats. Takes a few minutes; needs `ffmpeg` (with libwebp) on PATH for the
// maps.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { humanHand, type MapImage } from "@motion-sdk/scene/kits";
import { pngRgba } from "@motion-sdk/scene/model";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const models = join(root, "crates/motion-sdk-render/assets/models");
const dir = join(models, "human-hand");
const arg = process.argv.indexOf("--size");
const size = arg > 0 ? Number(process.argv[arg + 1]) : 2048;

const started = performance.now();
const hand = humanHand({ textureSize: size });
mkdirSync(dir, { recursive: true });
writeFileSync(join(models, "human-hand.glb"), hand.glb);

const half = (img: MapImage): MapImage => {
  const w = img.width / 2;
  const h = img.height / 2;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        const at = (dx: number, dy: number) => img.data[((y * 2 + dy) * img.width + x * 2 + dx) * 4 + c];
        data[(y * w + x) * 4 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1) + 2) >> 2;
      }
  return { width: w, height: h, data };
};
// Lossless: the maps are smooth enough that a block codec (JPEG, lossy WebP) leaves its block grid
// in them, which the normal map turns into faceted squares under a raking light.
const webp = (name: string, img: MapImage) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${img.width}x${img.height}`, "-i", "-", "-c:v", "libwebp", "-lossless", "1", "-compression_level", "6", "-pix_fmt", "bgra", join(dir, `${name}.webp`)], {
    input: img.data,
  });
const png = (name: string, img: MapImage) => writeFileSync(join(dir, `${name}.png`), pngRgba(img.width, img.height, img.data, (b) => new Uint8Array(deflateSync(b, { level: 9 }))));

const maps = hand.maps!;
webp("albedo", maps.albedo);
webp("normal", maps.normal);
webp("orm", maps.orm);
// Thickness, curvature and the zones change slowly: half size is plenty.
png("shape", size > 1024 ? half(maps.shape) : maps.shape);
png("zones", size > 1024 ? half(maps.zones) : maps.zones);

// Joint origins exactly as the renderer composes them: float32 offsets added down the chain.
const f32 = (x: number) => {
  const v = Math.fround(x);
  for (let p = 1; p < 10; p++) if (Math.fround(Number(v.toPrecision(p))) === v) return Number(v.toPrecision(p));
  return v;
};
const world = new Map<string, number[]>();
for (const j of hand.joints) {
  const base = j.parent ? world.get(j.parent)! : [0, 0, 0];
  world.set(
    j.name,
    j.offset.map((o, k) => Math.fround(base[k] + Math.fround(o))),
  );
}
console.log("const GLTF_JOINTS = {");
for (const [name, p] of world) console.log(`  "${name}": [${p.map(f32).join(", ")}],`);
console.log("} as const;");
console.log(JSON.stringify(hand.stats, null, 2));
console.log(`done in ${((performance.now() - started) / 1000).toFixed(0)} s`);

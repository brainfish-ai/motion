// Bakes the skin maps for `head.glb` with `skinMaps` (`@motion-sdk/scene/kits`): everything is
// measured from the mesh and its blend shapes, and the colour map only sharpens the lip border and
// gets its teeth, gums and tongue repainted.
//
//   node examples/face/rocketbox/skin.ts
//
// Writes `skin_regions.png`, `skin_shape.png`, `skin_wrinkles.png`, `skin_mask.png` and
// `skin_color.jpg` next to this file, and prints the lip and pore settings that fit the head.
// Needs `ffmpeg` on PATH to read and write the JPEG.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { glbMesh, skinMaps } from "@motion-sdk/scene/kits";
import { pngRgba } from "@motion-sdk/scene/model";

const here = dirname(fileURLToPath(import.meta.url));
const head = glbMesh(new Uint8Array(readFileSync(join(here, "head.glb"))), "Head");
const size = 2048;
const raw = execFileSync("ffmpeg", ["-v", "error", "-i", join(here, "head_color.jpg"), "-vf", `scale=${size}:${size}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], {
  maxBuffer: size * size * 4 + 1024,
});
// The mesh is Z-up and faces -Y.
const maps = skinMaps(head, {
  size: 1024,
  wrinkleSize: 2048,
  up: [0, 0, 1],
  front: [0, -1, 0],
  color: { width: size, height: size, data: new Uint8Array(raw) },
});

const deflate = (b: Uint8Array) => new Uint8Array(deflateSync(b, { level: 9 }));
for (const [name, img] of Object.entries({ regions: maps.regions, shape: maps.shape, wrinkles: maps.wrinkles, mask: maps.mask })) {
  writeFileSync(join(here, `skin_${name}.png`), pngRgba(img.width, img.height, img.data, deflate));
}
const color = maps.color!;
execFileSync(
  "ffmpeg",
  ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${color.width}x${color.height}`, "-i", "-", "-q:v", "3", join(here, "skin_color.jpg")],
  { input: color.data },
);
console.log(JSON.stringify({ lips: maps.lips, pores: maps.pores, found: { teeth: maps.found.teeth, gums: maps.found.gums, tongue: maps.found.tongue } }));

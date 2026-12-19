#!/usr/bin/env node
// Crop a PNG and scale it up with nearest-neighbour sampling, so single
// pixels stay visible (used for CI review crops).
//
//   node scripts/crop-png.mjs in.png out.png <x> <y> <width> <height> [scale]
import { readFileSync, writeFileSync } from "node:fs";
import pngjs from "pngjs";

const [input, output, ...rest] = process.argv.slice(2);
const [x, y, w, h, scale = 4] = rest.map(Number);
if (!input || !output || [x, y, w, h].some((v) => !Number.isInteger(v) || v < 0)) {
  console.error("usage: crop-png.mjs in.png out.png <x> <y> <width> <height> [scale]");
  process.exit(2);
}
const src = pngjs.PNG.sync.read(readFileSync(input));
if (x + w > src.width || y + h > src.height) {
  console.error(`crop ${x},${y} ${w}x${h} is outside ${src.width}x${src.height}`);
  process.exit(1);
}
const out = new pngjs.PNG({ width: w * scale, height: h * scale });
for (let oy = 0; oy < out.height; oy++) {
  for (let ox = 0; ox < out.width; ox++) {
    const s = ((y + Math.floor(oy / scale)) * src.width + x + Math.floor(ox / scale)) * 4;
    src.data.copy(out.data, (oy * out.width + ox) * 4, s, s + 4);
  }
}
writeFileSync(output, pngjs.PNG.sync.write(out));

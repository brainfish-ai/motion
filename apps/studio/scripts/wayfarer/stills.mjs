#!/usr/bin/env node
// Path traces one still per act through `studio-film`, as the desktop Film export does, with
// each act's lens set for depth of field.
//
//   node scripts/wayfarer/stills.mjs [outDir] [--width 960] [--samples 48] [--only 1,3]

import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ROOT, withGenerator } from "./load.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { width: { type: "string", default: "960" }, samples: { type: "string", default: "48" }, only: { type: "string" } },
});
const out = resolve(positionals[0] ?? join(tmpdir(), "wayfarer-stills"));
const width = Number(values.width);
const height = Math.round((width * 9) / 16);
const STILLS = [
  ["act1_canyon", 75],
  ["act2_dunes", 270],
  ["act3_coast", 450],
  ["act4_underwater", 630],
];

await mkdir(out, { recursive: true });
execFileSync("cargo", ["build", "--release", "-p", "studio-film", "--example", "still"], { cwd: ROOT, stdio: "inherit" });

await withGenerator(async ({ buildWayfarer, filmLens }, scripts, load) => {
  const { document, acts } = buildWayfarer(scripts);
  const { filmScene, defaultFilmSettings } = await load("/src/viewport3d/film.ts");
  const { emptyLibrary } = await load("/src/viewport3d/compile.ts");
  const only = values.only?.split(",").map(Number);
  for (const [index, [name, frame]] of STILLS.entries()) {
    if (only && !only.includes(index + 1)) continue;
    const { scene, exposure } = filmScene(document, frame, width / height, emptyLibrary());
    const settings = {
      ...defaultFilmSettings(document),
      samples: Number(values.samples),
      bounces: document.render.bounces,
      exposure,
      ...filmLens(acts, frame, scene.camera.position),
    };
    const sceneFile = join(tmpdir(), `${name}.scene.json`);
    const settingsFile = join(tmpdir(), `${name}.settings.json`);
    await writeFile(sceneFile, JSON.stringify(scene));
    await writeFile(settingsFile, JSON.stringify(settings));
    const binary = join(ROOT, "target/release/examples/still");
    execFileSync(binary, [sceneFile, settingsFile, join(out, `${name}.png`), String(width), String(height)], { stdio: "inherit" });
  }
});

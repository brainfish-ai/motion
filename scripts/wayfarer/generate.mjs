#!/usr/bin/env node
// Rewrites crates/studio-db/seeds/wayfarer/project.json from the generator.
//
//   node scripts/wayfarer/generate.mjs

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SEED, withGenerator } from "./load.mjs";

await withGenerator(async ({ seedFile }, scripts) => {
  const file = seedFile(scripts);
  await writeFile(join(SEED, "project.json"), `${JSON.stringify(file)}\n`);
  const { objects, materials, timeline, tris, loc } = file.document;
  console.log(`objects ${objects.length}, materials ${materials.length}, tracks ${timeline.tracks.length}, tris ${tris}, loc ${loc}`);
});

#!/usr/bin/env node
// Rewrites crates/studio-db/seeds/storybook/project.json from the generator.
//
//   node scripts/storybook/generate.mjs

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SEED = join(ROOT, "crates/studio-db/seeds/storybook");

const vite = await createServer({ root: ROOT, configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { SCRIPT_FILES, seedFile } = await vite.ssrLoadModule("/scripts/storybook/build.ts");
  const scripts = Object.fromEntries(await Promise.all(SCRIPT_FILES.map(async (name) => [name, await readFile(join(SEED, name), "utf8")])));
  const file = seedFile(scripts);
  await writeFile(join(SEED, "project.json"), `${JSON.stringify(file)}\n`);
  const { objects, materials, timeline } = file.document;
  console.log(`objects ${objects.length}, materials ${materials.length}, tracks ${timeline.tracks.length}, loc ${file.document.loc}`);
} finally {
  await vite.close();
}

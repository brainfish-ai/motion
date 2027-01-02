#!/usr/bin/env node
// Rewrites a seeded game's project.json from its generator.
//
//   node scripts/generate-seed.mjs street-tennis
//
// The generator is scripts/<id>/build.ts: it exports SCRIPT_FILES (the main
// script first) and build(scripts), which returns the seed file.

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ids = process.argv.slice(2);
if (!ids.length) throw new Error("name the seeds to generate, such as street-tennis");

const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  for (const id of ids) {
    const seed = join(root, "crates/studio-db/seeds", id);
    const generator = await vite.ssrLoadModule(`/scripts/${id}/build.ts`);
    const scripts = Object.fromEntries(await Promise.all(generator.SCRIPT_FILES.map(async (name) => [name, await readFile(join(seed, name), "utf8")])));
    const file = generator.build(scripts);
    await writeFile(join(seed, "project.json"), `${JSON.stringify(file)}\n`);
    const { objects, materials, tris, loc } = file.document;
    console.log(`${id}: objects ${objects.length}, materials ${materials.length}, tris ${tris}, loc ${loc}`);
  }
} finally {
  await vite.close();
}

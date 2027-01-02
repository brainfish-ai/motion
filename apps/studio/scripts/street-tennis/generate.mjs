#!/usr/bin/env node
// Rewrites crates/studio-db/seeds/street-tennis/project.json from the generator.
//
//   node scripts/street-tennis/generate.mjs

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const seed = join(root, "crates/studio-db/seeds/street-tennis");

const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const build = await vite.ssrLoadModule("/scripts/street-tennis/build.ts");
  const scripts = Object.fromEntries(await Promise.all(build.SCRIPT_FILES.map(async (name) => [name, await readFile(join(seed, name), "utf8")])));
  const file = build.buildStreetTennis(scripts);
  await writeFile(join(seed, "project.json"), `${JSON.stringify(file)}\n`);
  const { objects, materials, tris, loc } = file.document;
  console.log(`objects ${objects.length}, materials ${materials.length}, tris ${tris}, loc ${loc}`);
} finally {
  await vite.close();
}

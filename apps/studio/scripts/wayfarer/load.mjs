// Loads the TypeScript generator through Vite, with the seed's scripts read from disk.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const SEED = join(ROOT, "crates/studio-db/seeds/wayfarer");

export async function withGenerator(run) {
  const vite = await createServer({ root: ROOT, configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const build = await vite.ssrLoadModule("/scripts/wayfarer/build.ts");
    const scripts = Object.fromEntries(await Promise.all(build.SCRIPT_FILES.map(async (name) => [name, await readFile(join(SEED, name), "utf8")])));
    await run(build, scripts, (path) => vite.ssrLoadModule(path));
  } finally {
    await vite.close();
  }
}

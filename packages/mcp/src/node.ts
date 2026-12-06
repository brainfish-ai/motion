/**
 * Load the generated content and the wasm validator from a `dist/` folder on
 * disk (the CLI and the tests; the Vercel bundle inlines both instead).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Content } from "./content.ts";
import { cliValidator, wasmValidator, type AuthoringGlue, type Validator } from "./validate.ts";
import { motionBin, type LocalOptions } from "./local.ts";

export function loadContent(dist: string): Content {
  const file = join(dist, "content.json");
  if (!existsSync(file)) throw new Error(`${file} is missing: run \`npm run build -w @motion-sdk/mcp\``);
  return JSON.parse(readFileSync(file, "utf8")) as Content;
}

export function hasWasm(dist: string): boolean {
  return existsSync(join(dist, "wasm/motion_sdk_bg.wasm"));
}

/** The wasm validator when bundled, else the motion-sdk CLI. */
export function loadValidator(dist: string, o: LocalOptions = {}): Validator {
  if (hasWasm(dist)) {
    return wasmValidator(async () => ({
      glue: (await import(pathToFileURL(join(dist, "wasm/motion_sdk.js")).href)) as AuthoringGlue,
      bytes: readFileSync(join(dist, "wasm/motion_sdk_bg.wasm")),
    }));
  }
  return cliValidator(() => motionBin(o));
}

#!/usr/bin/env node
// TypeScript follows @motion-sdk/core's source imports into every wasm bundle
// folder. Studio only needs the real WebGL build at runtime; this writes tiny
// stubs for any missing sibling bundles so `tsc` can resolve them locally and
// in Studio CI without rebuilding the full SDK matrix.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const monorepo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const wasmRoot = join(monorepo, "packages/core/wasm");
const donor = join(wasmRoot, "webgl");
const bundles = [
  "webgpu",
  "webgpu-authoring",
  "webgl",
  "webgpu-xr",
  "webgl-xr",
  "webgpu-splat",
  "webgl-splat",
  "webgpu-physics",
  "webgl-physics",
  "webgpu-outdoor",
  "webgl-outdoor",
  "webgpu-motion-blur",
  "webgl-motion-blur",
  "webgpu-print",
  "webgl-print",
  "webgpu-fur",
  "webgl-fur",
  "webgpu-controlnet",
  "webgl-controlnet",
  "path-trace",
];

const fallbackJs = `const missing = () => Promise.reject(new Error("this renderer bundle is not included"));
export default missing;
export class Engine {}
export const validate = () => '{"issues":[]}';
`;

const fallbackDts = `export default function init(options?: unknown): Promise<void>;
export class Engine {
  constructor(...args: never[]);
}
export function validate(json: string, authoring?: boolean): string;
`;

let wrote = 0;
for (const bundle of bundles) {
  const dir = join(wasmRoot, bundle);
  const jsPath = join(dir, "motion_sdk.js");
  if (existsSync(jsPath)) continue;
  mkdirSync(dir, { recursive: true });
  writeFileSync(jsPath, fallbackJs);
  const donorDts = join(donor, "motion_sdk.d.ts");
  if (existsSync(donorDts)) {
    // Reuse the real WebGL declarations so `import type { Engine }` stays accurate.
    writeFileSync(join(dir, "motion_sdk.d.ts"), readFileSync(donorDts));
    const donorBg = join(donor, "motion_sdk_bg.wasm.d.ts");
    if (existsSync(donorBg)) copyFileSync(donorBg, join(dir, "motion_sdk_bg.wasm.d.ts"));
  } else {
    writeFileSync(join(dir, "motion_sdk.d.ts"), fallbackDts);
    writeFileSync(join(dir, "motion_sdk_bg.wasm.d.ts"), "export {};\n");
  }
  wrote++;
}
console.log(`stubbed ${wrote} missing wasm bundle(s) under packages/core/wasm`);

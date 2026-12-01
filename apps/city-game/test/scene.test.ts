import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatIssues, validate } from "@motion-sdk/core/validate";
import { generateCity } from "../src/city";
import { buildScene } from "../src/scene";

// The authoring wasm comes from scripts/build-wasm.sh; CI always has it.
const wasm = new URL("../../../packages/core/wasm/webgpu-authoring/motion_sdk_bg.wasm", import.meta.url);
const haveWasm = existsSync(wasm) || !!process.env.CI;

describe("scene", () => {
  it.skipIf(!haveWasm)("validates clean with the engine validator", async () => {
    const report = await validate(buildScene(generateCity(2026)), { final: true });
    expect(formatIssues(report)).toBe("");
  });
});

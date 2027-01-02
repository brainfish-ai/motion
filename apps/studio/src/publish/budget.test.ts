import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUDGET_BYTES, budgetOf, kb, type PlayerFile, type PlayerManifest } from "./budget";
import { sizeCheck } from "./checks";

const file = (path: string, brotli: number, group: PlayerFile["group"], part: PlayerFile["part"]): PlayerFile => ({
  path,
  bytes: brotli * 3,
  gzip: brotli + 10,
  brotli,
  group,
  part,
});

const manifest: PlayerManifest = {
  format: 1,
  entry: "assets/player.js",
  css: [],
  notices: { path: "THIRD_PARTY_NOTICES.txt", packages: 2, complete: true },
  files: [
    file("assets/engine.wasm", 250_000, "webgpu", "engine"),
    file("assets/engine.js", 6_000, "webgpu", "engine"),
    file("assets/live.wasm", 24_000, "webgpu", "physics"),
    file("assets/player.js", 14_000, "webgpu", "kit"),
    file("assets/webgl.wasm", 900_000, "webgl2", "engine"),
    file("THIRD_PARTY_NOTICES.txt", 40_000, "extra", "notices"),
  ],
};

const project = { "scene.json": 8_000, "game.js": 15_000, "index.html": 400, "entities.json": 3_600 };

describe("size budget", () => {
  it("adds the WebGPU download and keeps the fallback and notices apart", () => {
    const budget = budgetOf(manifest, project);
    expect(Object.fromEntries(budget.parts.map((p) => [p.id, p.bytes]))).toEqual({
      engine: 256_000,
      physics: 24_000,
      kit: 14_000,
      scene: 8_000,
      scripts: 15_000,
      page: 4_000,
    });
    expect(budget.total).toBe(321_000);
    expect(budget.over).toBe(0);
    expect(budget.webgl2Extra).toBe(900_000);
    expect(sizeCheck(budget)).toMatchObject({ status: "pass", detail: "321 kB of the 500 kB budget." });
  });

  it("warns, and never fails, over the budget", () => {
    const budget = budgetOf(manifest, { ...project, "game.js": 200_000 });
    expect(budget.over).toBe(6_000);
    expect(sizeCheck(budget)).toMatchObject({ status: "warn", detail: "506 kB, 6.0 kB over the 500 kB budget." });
  });

  it("allows exactly the budget", () => {
    const budget = budgetOf(manifest, { ...project, "game.js": 15_000 + BUDGET_BYTES - 321_000 });
    expect(budget.total).toBe(BUDGET_BYTES);
    expect(sizeCheck(budget).status).toBe("pass");
  });

  it("uses the repository's target", () => {
    const targets = JSON.parse(readFileSync(join(process.cwd(), "../../size-budget.json"), "utf8")) as Record<string, unknown>;
    expect(JSON.stringify(targets)).toContain(`"studio game (street tennis web page, webgpu, brotli)":${BUDGET_BYTES}`);
  });

  it("formats kilobytes", () => {
    expect([kb(999), kb(15_430), kb(341_200)]).toEqual(["1.0 kB", "15.4 kB", "341 kB"]);
  });
});

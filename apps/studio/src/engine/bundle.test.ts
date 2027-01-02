import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sceneBundle } from "./bundle";
import { Studio } from "./engine";
import { loadSeed, PROJECT_IDS } from "./seeds";

// The scene functions the sample scripts call, typed loosely: the check is about the module
// being well formed, with every name declared exactly once.
const STUBS = Object.entries({
  "@motion-sdk/core": "studioScene latheBevel radialKnurl cameraRig keyLight rimLight timeline contactShadow perforate cylinder slab volume",
  "@motion-sdk/scene":
    "detailMaterial brushedMetal anodizedMetal matteBackdrop swatch oiledWood sunrayPaint vulcanizedRubber naturalStone boardConcrete glass stillWater physicalSky",
})
  .map(([module, names]) => {
    const exports = names.split(" ").map((n) => `  export function ${n}(...args: unknown[]): any;`);
    return `declare module "${module}" {\n${exports.join("\n")}\n}`;
  })
  .join("\n");

const TSC = fileURLToPath(new URL("../../node_modules/.bin/tsc", import.meta.url));

// Game projects are checked against the real packages: their scripts depend on the exact types.
const PATHS = Object.fromEntries(
  Object.entries({ "@motion-sdk/game": "game/src/index.ts", "@motion-sdk/core/physics": "core/src/physics.ts" }).map(
    ([name, file]) => [name, [fileURLToPath(new URL(`../../../../packages/${file}`, import.meta.url))]],
  ),
);

/** Compiler output for the bundle, empty when it type-checks. */
function typeCheck(bundle: string): string {
  const dir = mkdtempSync(join(tmpdir(), "scene-bundle-"));
  try {
    writeFileSync(join(dir, "bundle.ts"), bundle);
    writeFileSync(join(dir, "sdk.d.ts"), STUBS);
    const compilerOptions = {
      noEmit: true,
      strict: true,
      target: "es2023",
      lib: ["es2023", "dom"],
      module: "esnext",
      moduleResolution: "bundler",
      allowImportingTsExtensions: true,
      skipLibCheck: true,
      types: [],
      paths: PATHS,
    };
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions, files: ["bundle.ts", "sdk.d.ts"] }));
    execFileSync(TSC, ["-p", "."], { cwd: dir, encoding: "utf8" });
    return "";
  } catch (error) {
    return (error as { stdout?: string }).stdout || String(error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const open = (id: string) => new Studio(loadSeed(id)!);
const bundleOf = (studio: Studio) => sceneBundle(studio.snapshot().document);

describe("scene bundle export", () => {
  it.each(PROJECT_IDS)("type-checks as one module: %s", (id) => {
    expect(typeCheck(bundleOf(open(id)))).toBe("");
  });

  it("hoists and merges imports and keeps one default export", () => {
    const bundle = bundleOf(open("architectural-desk-lamp"));
    const lines = bundle.split("\n");
    const lastImport = lines.findLastIndex((l) => l.startsWith("import ") || l.startsWith("} from "));
    expect(lastImport).toBeLessThan(lines.findIndex((l) => l.startsWith("// =====")));
    expect(count(bundle, /from "@motion-sdk\/core"/g)).toBe(1);
    expect(count(bundle, /from "@motion-sdk\/scene"/g)).toBe(1);
    expect(bundle).not.toMatch(/from "\.\//);
    expect(count(bundle, /^export default /gm)).toBe(1);
    expect(bundle).toContain("export const scene = studioScene({");
  });

  it("carries the latest edits", () => {
    const studio = open("architectural-desk-lamp");
    const dial = { object: "dimmer_dial", modifier: "radial_knurl" };
    studio.dispatch({ type: "SetMaterialParam", material: "brass", param: "roughness", value: 0.37 });
    studio.dispatch({ type: "SetMaterialParam", material: "graphite", param: "roughness", value: 0.51 });
    studio.dispatch({ type: "SetModifierParam", ...dial, param: "teeth", value: 43 });
    studio.dispatch({ type: "SetModifierParam", ...dial, param: "pitch_mm", value: 1.3 });
    studio.dispatch({ type: "SetLightParam", light: "softbox_key", param: "intensity", value: 1.4 });
    studio.dispatch({ type: "SetLightParam", light: "softbox_key", param: "kelvin", value: 5200 });
    studio.dispatch({ type: "AddModifier", object: "dimmer_dial", kind: "mirror" });
    studio.dispatch({ type: "SetTransform", object: "dimmer_dial", rotation: [0, 90, 61] });
    const bundle = bundleOf(studio);
    for (const text of [
      "roughness: 0.37,",
      "roughness: 0.51,",
      "teeth: 43,",
      "knurlPitch: 1.3,   // mm · 43-tooth radial cut",
      "intensity: 1.4,",
      "kelvin: 5200,",
      '{ type: "mirror", axis: "x" },',
      "rotation: [0, 90, 61]",
    ]) {
      expect(bundle).toContain(text);
    }
    expect(typeCheck(bundle)).toBe("");
  });

  it("refuses scripts it cannot join", () => {
    const studio = open("architectural-desk-lamp");
    const edit = (file: string, extra: string) => {
      const source = studio.document.scripts.find((s) => s.name === file)!.source;
      studio.dispatch({ type: "UpdateSceneScript", file, source: source + extra });
    };
    edit("materials.ts", "export const brass = 1;\n");
    expect(() => bundleOf(studio)).toThrow("`brass` is declared in both lamp.scene.ts and materials.ts");
    studio.undo();
    edit("studio.ts", "export const broken = (;\n");
    expect(() => bundleOf(studio)).toThrow("before exporting");
  });
});

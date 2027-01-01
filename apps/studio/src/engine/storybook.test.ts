import { describe, expect, it } from "vitest";
import { seedFile, type Scripts } from "../../scripts/storybook/build.ts";
import committed from "../../crates/studio-db/seeds/storybook/project.json";
import { canDrag } from "../components/viewport/drag";
import { compileScene, usesLiveViewport } from "../viewport3d/compile";
import { evaluate } from "../viewport3d/timeline";
import { Studio } from "./engine";
import { loadSeed } from "./seeds";
import { fromTemplate, nameFrom } from "./templates";

const open = () => new Studio(fromTemplate("storybook", "", nameFrom("", "storybook")));

describe("storybook template", () => {
  it("ships exactly what its generator builds from the committed scripts", () => {
    const { document } = loadSeed("storybook-kingdom")!;
    const scripts = Object.fromEntries(document.scripts.map((s) => [s.name, s.source])) as Scripts;
    // If this fails, run `node scripts/storybook/generate.mjs` and commit the result.
    expect(JSON.parse(JSON.stringify(seedFile(scripts)))).toEqual(committed);
  });

  it("opens as a live 3D project within the scene limits", () => {
    const { document } = open().snapshot();
    expect(document.id).toBe("storybook-2d-to-3d");
    expect(usesLiveViewport(document)).toBe(true);
    expect(document.objects.length).toBeLessThanOrEqual(500);
    expect(document.materials.length).toBeLessThanOrEqual(200);
    expect(document.timeline.tracks.length).toBeLessThanOrEqual(200);
    expect(document.objects.filter((o) => canDrag(document, o)).length).toBeGreaterThan(0);
    expect(open().verify().passed).toBe(true);
  });

  it("turns lamps on after dusk and stands the stone court where the drawings were", () => {
    const { document } = open().snapshot();
    const at = (frame: number) => {
      const posed = evaluate(document, frame);
      const scene = compileScene(posed, { aspect: 16 / 9 }) as unknown as { lighting: { lights: Record<string, unknown> } };
      return { lights: Object.keys(scene.lighting.lights), y: posed.objects.find((o) => o.id === "court_front")!.transform.position[1] };
    };
    expect(at(0).lights).not.toContain("lamp_fountain");
    expect(at(0).y).toBe(-40);
    expect(at(600).lights).toContain("lamp_fountain");
    expect(at(600).y).toBe(0);
  });

  it("keeps every frame within what the renderer can blend", () => {
    const { document } = open().snapshot();
    const pairs = ["far", "back", "mid", "front"].map((layer) => [`ink_${layer}`, `court_${layer}`]);
    pairs.push(["ink_moon", "moon"]);
    let lamps = 0;
    const hidden: string[] = [];
    for (let frame = 0; frame < document.timeline.frames; frame++) {
      const objects = new Map(evaluate(document, frame).objects.map((o) => [o.id, o]));
      lamps = Math.max(lamps, [...objects.values()].filter((o) => o.light && o.visible && o.light.intensity > 0).length);
      // An opaque stone hides its drawing outright, so the drawing must have faded out first.
      for (const [drawing, stone] of pairs) {
        if (objects.get(stone)!.opacity === 1 && objects.get(drawing)!.opacity! > 0) hidden.push(`${drawing} @ ${frame}`);
      }
    }
    // The engine shades eight lights; a ninth darkens the scene in a single frame.
    expect(lamps).toBeLessThanOrEqual(8);
    expect(hidden).toEqual([]);
  });

  it("follows edits to the bound palette script", () => {
    const studio = open();
    studio.dispatch({ type: "SetMaterialParam", material: "sandstone", param: "roughness", value: 0.4 });
    const source = studio.snapshot().document.scripts.find((s) => s.name === "storybook.palette.ts")!.source;
    expect(source).toMatch(/sandstone = naturalStone\(\{[^}]*roughness: 0\.4/);
    expect(studio.verify().passed).toBe(true);
  });
});

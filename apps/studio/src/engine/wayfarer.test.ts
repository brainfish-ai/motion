import { describe, expect, it } from "vitest";
import { ACT_FRAMES } from "../../scripts/wayfarer/acts/act.ts";
import { buildWayfarer, filmLens, seedFile, type Scripts } from "../../scripts/wayfarer/build.ts";
import committed from "../../crates/studio-db/seeds/wayfarer/project.json";
import { compileScene, emptyLibrary, usesLiveViewport } from "../viewport3d/compile";
import { fieldHeight, fieldMesh, type Heightfield } from "../viewport3d/heightfield";
import { evaluate } from "../viewport3d/timeline";
import { Studio } from "./engine";
import { loadSeed } from "./seeds";
import type { SceneDocument, Vec3 } from "./types";

const open = () => new Studio(loadSeed("wayfarer-evolution")!);
const scripts = () => Object.fromEntries(loadSeed("wayfarer-evolution")!.document.scripts.map((s) => [s.name, s.source])) as Scripts;
const SETS = ["act1", "act2", "act3", "act4"];
/** The ground each act's camera must stay above, by object id. */
const GROUND = [["canyon_floor"], ["dune_far", "dune_near"], ["beach"], ["reef_floor"]];

/** Height of the highest of `ids` under a world x, z. */
function groundAt(doc: SceneDocument, ids: string[], x: number, z: number): number {
  return Math.max(
    ...ids.map((id) => {
      const { geometry, transform } = doc.objects.find((o) => o.id === id)!;
      const field = geometry as Heightfield;
      const [dx, dz] = [x - transform.position[0], z - transform.position[2]];
      if (Math.abs(dx) > field.size[0] / 2 || Math.abs(dz) > field.size[1] / 2) return -Infinity;
      // The set waits below the stage between acts, so its own height is measured from the stage.
      return transform.position[1] + fieldHeight(field, dx, dz);
    }),
  );
}

describe("wayfarer showcase", () => {
  it("ships exactly what its generator builds from the committed scripts", () => {
    // If this fails, run `node scripts/wayfarer/generate.mjs` and commit the result.
    expect(JSON.parse(JSON.stringify(seedFile(scripts())))).toEqual(committed);
  });

  it("opens as a 24 second live 3D project within the scene limits", () => {
    const { document } = open().snapshot();
    expect(document.timeline.frames / document.timeline.fps).toBe(24);
    expect(usesLiveViewport(document)).toBe(true);
    expect(document.objects.length).toBeLessThanOrEqual(500);
    expect(document.materials.length).toBeLessThanOrEqual(200);
    expect(document.timeline.tracks.length).toBeLessThanOrEqual(200);
    expect(open().verify().passed).toBe(true);
  });

  it("puts one set on stage at a time and never lights more than eight lamps", () => {
    const { document } = open().snapshot();
    for (let frame = 0; frame < document.timeline.frames; frame += 15) {
      const posed = evaluate(document, frame);
      const onStage = SETS.filter((id) => posed.objects.find((o) => o.id === id)!.transform.position[1] === 0);
      expect(onStage, `frame ${frame}`).toEqual([SETS[Math.floor(frame / ACT_FRAMES)]]);
      const lamps = posed.objects.filter((o) => o.light && o.visible && o.light.intensity > 0);
      expect(lamps.length, `frame ${frame}`).toBeLessThanOrEqual(8);
    }
  });

  it("keeps every act's camera above the ground with a clear view of its subject", () => {
    const { document } = open().snapshot();
    for (let frame = 0; frame < document.timeline.frames; frame += 15) {
      const act = Math.floor(frame / ACT_FRAMES);
      const posed = evaluate(document, frame);
      const camera = posed.objects.find((o) => o.id === document.active_camera)!;
      const eye = camera.transform.position;
      const target = camera.camera!.target!;
      // The last fifth of the sight line is the subject itself, which stands on the ground.
      for (let t = 0; t <= 0.8; t += 0.05) {
        const [x, y, z] = eye.map((v, i) => v + (target[i] - v) * t) as Vec3;
        expect(y - groundAt(posed, GROUND[act], x, z), `frame ${frame}, ${t.toFixed(2)} along the sight line`).toBeGreaterThan(0.05);
      }
    }
  });

  it("gives the path tracer a focused lens for every act", () => {
    const { acts } = buildWayfarer(scripts());
    for (let act = 0; act < acts.length; act++) {
      const lens = filmLens(acts, act * ACT_FRAMES, acts[act].camera.from);
      expect(lens.aperture).toBeGreaterThan(0);
      expect(lens.focusDistance).toBeGreaterThan(1);
    }
  });

  it("builds height fields the same way every time, with unit normals", () => {
    const field: Heightfield = { type: "heightfield", size: [4, 2], segments: 16, noise: { amplitude: 0.2, scale: 1, seed: 5 }, waves: [{ angle: 40, length: 0.7, amplitude: 0.1 }] };
    const mesh = fieldMesh(field);
    expect(mesh.positions.length).toBe(17 * 9 * 3);
    expect(Array.from(fieldMesh(field).positions)).toEqual(Array.from(mesh.positions));
    const normals = mesh.normals!;
    for (let i = 0; i < normals.length; i += 3) expect(Math.hypot(normals[i], normals[i + 1], normals[i + 2])).toBeCloseTo(1, 5);
  });

  it("reuses built meshes between frames, so playback doesn't rebuild the scene", () => {
    const { document } = open().snapshot();
    const meshes = (frame: number) => {
      const scene = compileScene(evaluate(document, frame), { aspect: 16 / 9, outputAspect: 16 / 9, quality: "preview", camera: null, library: emptyLibrary() });
      return Object.values(scene.nodes as Record<string, { mesh?: { geometry: unknown } }>).flatMap((node) => (node.mesh ? [node.mesh.geometry] : []));
    };
    const first = meshes(0);
    expect(meshes(1).filter((geometry, i) => geometry !== first[i] && JSON.stringify(geometry).includes("data:"))).toEqual([]);
  });

  it("follows edits to the bound palette script", () => {
    const studio = open();
    studio.dispatch({ type: "SetMaterialParam", material: "brass", param: "roughness", value: 0.41 });
    const source = studio.snapshot().document.scripts.find((s) => s.name === "wayfarer.palette.ts")!.source;
    expect(source).toMatch(/brass = brushedMetal\(\{[^}]*roughness: 0\.41/);
    expect(studio.verify().passed).toBe(true);
  });
});

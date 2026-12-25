/**
 * Inverted Physics — four playable, real-time WebGL scenes where materials
 * behave opposite to expectation: iron shatters, brick jiggles like jelly, a
 * water droplet crystallises, and brass drapes like warm taffy.
 *
 * Live at /demos/inverted-physics (opt-in physics bundle; +0 bytes on lean /
 * authoring / WebGL2 player caps). Scene tabs, Trigger/Replay, orbit and
 * PBR / Clay / Wireframe passes are wired through DemoStage.
 *
 *   node --experimental-strip-types examples/ts/inverted-physics.ts
 */
import {
  buildInvertedScene,
  DEFAULT_SCENE,
  patchesForPass,
  scenesExport,
  type InvertedSceneId,
  type RenderPass,
} from "../../apps/docs/lib/inverted-physics-scene.ts";

export const scene = buildInvertedScene(DEFAULT_SCENE, "pbr");

/** Multi-scene catalog consumed by DemoStage (`scenes: true` in demos.mjs). */
export const scenes = scenesExport();

/** Live material inspection passes (polar-explorer pattern). */
export const actions = {
  list: [
    { label: "PBR", key: "1", patch: patchesForPass("pbr") },
    { label: "Clay", key: "2", patch: patchesForPass("clay") },
    { label: "Wireframe", key: "3", patch: patchesForPass("wireframe") },
  ],
};

export type { InvertedSceneId, RenderPass };

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

/**
 * Polar Explorer Showcase — real-time 214,798-tri rigged & animated character
 * in Motion SDK with baked normal/AO/roughness maps, opt-in shell/fin wind fur
 * (`@motion-sdk/core/fur`), and LIT / CLAY / WIREFRAME inspection passes.
 *
 * Asset provenance and commercial-safe licenses:
 * - Concept reference image: Tongyi-MAI/Z-Image-Turbo (Apache-2.0)
 * - Base 3D mesh & PBR synthesis: microsoft/TRELLIS.2-4B (MIT)
 * - Retopology, shell/fin fur, 27-bone rig & clips: Blender 5.0 (CC0 / MIT)
 * - glTF compression: @gltf-transform/cli + meshoptimizer (MIT)
 * See apps/docs/public/showcase/polar-explorer/CREDITS.md and LICENSE.md.
 *
 *   node examples/ts/polar-explorer.ts
 */
import {
  buildPolarExplorerScene,
  patchesForClip,
  patchesForPass,
} from "../../apps/docs/lib/polar-explorer-scene.ts";

export const scene = buildPolarExplorerScene("lit", "blizzard_idle", true);

/** Interactive pass & animation controls used by the /demos/polar-explorer stage. */
export const actions = {
  list: [
    { label: "LIT", key: "1", patch: patchesForPass("lit", true) },
    { label: "CLAY", key: "2", patch: patchesForPass("clay", false) },
    { label: "WIREFRAME", key: "3", patch: patchesForPass("wireframe", false) },
    { label: "Blizzard idle", key: "4", patch: patchesForClip("blizzard_idle") },
    { label: "Wind walk", key: "5", patch: patchesForClip("wind_walk") },
  ],
};

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

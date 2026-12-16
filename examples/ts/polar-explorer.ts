/**
 * Polar Explorer Showcase — real-time 215K-tri rigged & animated character in
 * Motion SDK with baked normal/AO/roughness maps, opt-in shell/fin wind fur
 * (`@motion-sdk/core/fur`), and LIT / CLAY / WIREFRAME inspection passes.
 *
 * Asset provenance and commercial-safe licenses (Tongyi-MAI Z-Image-Turbo
 * Apache-2.0, Microsoft TRELLIS.2-4B MIT, Blender 5.0 pipeline, glTF-Transform
 * meshopt MIT): see apps/docs/public/showcase/polar-explorer/CREDITS.md.
 *
 *   node examples/ts/polar-explorer.ts
 */
import { buildPolarExplorerScene } from "../../apps/docs/lib/polar-explorer-scene.ts";

export const scene = buildPolarExplorerScene("lit", "blizzard_idle", true);

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

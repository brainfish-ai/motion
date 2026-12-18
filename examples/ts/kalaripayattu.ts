/**
 * Kalaripayattu triptych: a practitioner in a white-and-ochre kachai in a
 * red-earth kuzhi kalari, the clay mannequin and the OpenPose skeleton, all
 * driven by the same pose-locked 19-bone BVH clip and camera in lockstep.
 *
 * The practitioner is the Quaternius CC0 mannequin with costume materials
 * assigned per triangle by scripts/dress-dancers.mjs (same mesh and rig). The
 * clip is a pose-locked 19-bone BVH (193 frames @ 24 fps, 8.0 s) extracted from
 * human dance video (MIT OR Apache-2.0). The web demo plays it on the opt-in
 * `@motion-sdk/core/controlnet` player.
 *
 *   node examples/ts/kalaripayattu.ts
 */
import { buildIndianDanceScene, triptychFor } from "../../apps/docs/lib/indian-dance-scene.ts";

export const scene = buildIndianDanceScene("kalaripayattu", "human");

/** Panels of the /demos/kalaripayattu triptych: human dancer, mannequin, OpenPose. */
export const triptych = triptychFor("kalaripayattu");

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

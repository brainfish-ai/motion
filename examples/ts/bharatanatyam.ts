/**
 * Bharatanatyam triptych: a dancer in a crimson-and-gold Kanjeevaram costume
 * in a lamp-lit Chola temple, the clay mannequin and the OpenPose skeleton,
 * all driven by the same pose-locked 19-bone BVH clip and camera in lockstep.
 *
 * The dancer is the Quaternius CC0 female mannequin with costume materials
 * assigned per triangle by scripts/dress-dancers.mjs (same mesh and rig). The
 * clip is a pose-locked 19-bone BVH (193 frames @ 24 fps, 8.0 s) extracted from
 * human dance video (MIT OR Apache-2.0). The web demo plays it on the opt-in
 * `@motion-sdk/core/controlnet` player.
 *
 *   node examples/ts/bharatanatyam.ts
 */
import { buildIndianDanceScene, triptychFor } from "../../apps/docs/lib/indian-dance-scene.ts";

export const scene = buildIndianDanceScene("bharatanatyam", "human");

/** Panels of the /demos/bharatanatyam triptych: human dancer, mannequin, OpenPose. */
export const triptych = triptychFor("bharatanatyam");

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

/**
 * Bharatanatyam triptych: photorealistic human clip, clay mannequin and
 * OpenPose skeleton, all driven by the same pose-locked 19-bone BVH clip and
 * camera in lockstep.
 *
 * The live `/demos/bharatanatyam` stage shows the X-launch human MP4 in the
 * left panel by default (with a blurred letterbox fill) and keeps the dressed
 * Quaternius CC0 figure behind a toggle. The clip is a pose-locked 19-bone
 * BVH (193 frames @ 24 fps, 8.0 s) extracted from that human video
 * (MIT OR Apache-2.0), played on the opt-in `@motion-sdk/core/controlnet`
 * player for the mannequin and OpenPose panels.
 *
 *   node examples/ts/bharatanatyam.ts
 */
import { buildIndianDanceScene, triptychFor } from "../../apps/docs/lib/indian-dance-scene.ts";

export const scene = buildIndianDanceScene("bharatanatyam", "human");

/** Panels of the /demos/bharatanatyam triptych: human dancer, mannequin, OpenPose. */
export const triptych = triptychFor("bharatanatyam");

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The photo and its depth map were generated with
 * Nano Banana 3, and examples/gen/gen_depth_lane_mesh.py turned them into
 * the mesh; see apps/docs/public/showcase/depth-lane/LICENSE.md for the
 * prompts.
 *
 * Depth lane: one generated picture plus the depth map drawn from it, made
 * into a mesh you can move around and light.
 *
 * - lane.glb is a 192 x 108 grid whose vertices were pushed out along their
 *   camera rays by the depth map, with the triangles across big depth jumps
 *   dropped. From the capture camera (the origin, looking down -z, 40 degree
 *   field of view) it lines up with the photo; anywhere else it has depth.
 * - The camera drifts side to side and pushes in, looking down the lane at
 *   the arch, so the pots, the steps and the far houses slide past each
 *   other. A warm spot light on the `torch` node sweeps from the flower pots
 *   up the steps to the arch, across the wall to the blue door and back past
 *   the bicycle. A dim blue ambient and a
 *   faint moonlight from above are the only other light; the environment map
 *   is off.
 * - It is still one depth layer with nothing behind the pots or past the
 *   picture's edges, so the move stays small: a 30 degree orbit showed the
 *   mesh's edges and the holes behind near things.
 *
 *   node examples/ts/depth-lane.ts > depth-lane.json
 *   motion-sdk render depth-lane.json --export film
 *
 * The asset paths are site-absolute (/showcase/...): the docs serve them from
 * apps/docs/public. To render with the CLI from the repo root, point them at
 * that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, key, track, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/depth-lane";

const DURATION = 12;
// The camera looks down the lane at the arch while it drifts side to side
// and pushes in. The mesh only covers what the capture camera saw, so the
// drift stays small (0.64 m side to side) and the field of view is narrower
// than the capture's, which keeps the mesh's edges out of frame.
/** The capture camera's vertical field of view (FOV in examples/gen/gen_depth_lane_mesh.py). */
export const CAPTURE_FOV = 40;
const FOV = 30;
const LOOK: Vec3 = [-0.6, 0.3, -16];
const SIDE = 0.32;
const PUSH = 1.4;
const smooth = { curve: "smooth" as const };

// Twelve steps of one cosine cycle, so the last key matches the first.
const STEPS = 12;
const camKeys = Array.from({ length: STEPS + 1 }, (_, i) => {
  const phase = (i / STEPS) * 2 * Math.PI;
  const c = Math.cos(phase);
  return key((i / STEPS) * DURATION, [+(-SIDE * c).toFixed(3), +(0.12 * Math.sin(phase)).toFixed(3), +(-PUSH * (1 - c) / 2).toFixed(3)] as Vec3);
});

const scene = defineScene({
  seed: 5,
  meta: {
    title: "Depth lane",
    description: "A Nano Banana 3 photo and the depth map it drew, displaced into a mesh: the camera drifts and pushes in under a sweeping spot light.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { solid: "#05070d" }, reflections: "none" },
  textures: { lane: { src: `${ASSETS}/lane.jpg`, size: 2048 } },
  materials: { lane: { map: { texture: "lane" }, roughness: 0.85, metalness: 0, double_sided: true } },
  nodes: {
    lane: { mesh: { geometry: { model: { src: `${ASSETS}/lane.glb` } }, material: "lane", cast_shadows: false, receive_shadows: false } },
    // The spot light rides on this node: its yaw and pitch are keyed.
    torch: { transform: { position: [0.3, 0.6, -0.5], rotation: [-14, 28, 0] } },
  },
  lighting: {
    rig: null,
    lights: {
      night: { ambient: { color: "#5b74b0", intensity: 0.24 } },
      moon: { directional: { color: "#9fb4ff", intensity: 0.3, direction: [0.3, -1, -0.4] } },
      torch: { spot: { parent: "torch", position: [0, 0, 0], target: [0, 0, -1], color: "#ffb870", intensity: 34, angle: 13, penumbra: 0.6 } },
    },
  },
  camera: { position: camKeys[0].value, target: LOOK, fov: FOV },
  post: { vignette: 0.32, bloom: 0.12, bloom_threshold: 0.95, msaa: 4, grain: 0.03 },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      drift: track("$camera", "position", camKeys, smooth),
      aim: track("$camera", "look_at", [key(0, LOOK), key(DURATION, LOOK)]),
      // Flower pots (left) -> up the steps to the arch -> the wall and lamp -> the blue door (right) -> the bicycle -> back.
      sweep: track(
        "torch",
        "rotation",
        [key(0, [-14, 28, 0]), key(2.5, [-2, 6, 0]), key(4.5, [3, -7, 0]), key(7, [-8, -17, 0]), key(9.5, [-6, -3, 0]), key(12, [-14, 28, 0])],
        smooth,
      ),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 2.5, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

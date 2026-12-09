/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The room photo, its normal map and its roughness map
 * were generated with Nano Banana 3; see
 * apps/docs/public/showcase/relit-room/LICENSE.md for the prompts.
 *
 * Relit room: one generated picture on one flat plane, lit by a real light.
 *
 * - The plane is a single 16 x 9 quad with a PBR material: the photo as its
 *   colour map, the generated tangent-space `normal_map` and the generated
 *   roughness packed into a `metallic_roughness_map` (green channel).
 * - A warm point light rides on the `lamp` node and sweeps across the bench
 *   and shelves on a smooth closed path, so every jar, gear and brick picks
 *   up its own shading and glints. A dim cold ambient fill keeps the
 *   dark side readable, and the environment map is off so nothing else
 *   lights the plane. There is no geometry beyond the plane.
 * - The camera does a slow push in and back out, so the 10 second film loops.
 *
 *   node examples/ts/relit-room.ts > relit-room.json
 *   motion-sdk render relit-room.json --export film
 *
 * The texture paths are site-absolute (/showcase/...): the docs serve them
 * from apps/docs/public. To render with the CLI from the repo root, point them
 * at that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, key, track, type Camera, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/relit-room";

const DURATION = 10;
const PLANE: [number, number] = [16, 9];
const smooth = { curve: "smooth" as const };

// The lamp's path in front of the picture (z is its distance from the plane).
// First and last keys match, so the smooth curve closes into a loop.
const LAMP_PATH: [number, Vec3][] = [
  [0, [-6.0, 1.0, 1.4]],
  [2.5, [-1.5, -2.2, 1.2]],
  [5, [2.0, 1.8, 1.5]],
  [7.5, [5.6, -1.4, 1.2]],
  [10, [-6.0, 1.0, 1.4]],
];

const cam = (position: Vec3, fov: number): Camera => ({ position, target: [position[0] * 0.5, position[1] * 0.5, 0], fov });

const scene = defineScene({
  seed: 3,
  meta: {
    title: "Relit room",
    description: "One Nano Banana 3 room picture with its generated normal and roughness maps on a single plane, relit by a moving point light.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  // No environment map: the lamp and a dim ambient fill are the only light.
  environment: { background: { solid: "#07080b" }, reflections: "none" },
  textures: {
    room: { src: `${ASSETS}/room.jpg`, size: 2048 },
    room_normal: { src: `${ASSETS}/normal.jpg`, size: 2048 },
    room_rough: { src: `${ASSETS}/roughness.jpg`, size: 2048 },
  },
  materials: {
    room: {
      map: { texture: "room" },
      normal_map: { texture: "room_normal" },
      normal_scale: 1.4,
      metallic_roughness_map: { texture: "room_rough" },
      roughness: 1,
      metalness: 0,
    },
  },
  nodes: {
    picture: { mesh: { geometry: { plane: { size: PLANE } }, material: "room", cast_shadows: false } },
    lamp: { transform: { position: LAMP_PATH[0][1] } },
  },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#6f86b8", intensity: 0.17 } },
      lamp: { point: { parent: "lamp", position: [0, 0, 0], color: "#ffb36b", intensity: 21, range: 5.8 } },
    },
  },
  camera: cam([0, 0, 11.4], 40),
  post: { vignette: 0.3, bloom: 0.15, bloom_threshold: 0.95, msaa: 4, grain: 0.03 },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      lamp: track("lamp", "position", LAMP_PATH.map(([t, p]) => key(t, p)), smooth),
      // A slow push in and back out: about 5 % closer at the midpoint.
      dolly: track("$camera", "position", [key(0, [-0.25, 0, 11.4]), key(5, [0.25, -0.1, 10.8]), key(10, [-0.25, 0, 11.4])], smooth),
      aim: track("$camera", "look_at", [key(0, [-0.12, 0, 0]), key(5, [0.12, -0.05, 0]), key(10, [-0.12, 0, 0])], smooth),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 5.6, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The four paper layers were generated with Nano Banana 3;
 * see apps/docs/public/showcase/paper-valley/LICENSE.md for the prompts and
 * how the layers were keyed.
 *
 * Paper valley: a cut-paper diorama made from four generated layers, given
 * real depth by the camera.
 *
 * - Parallax: the sky, hills, cabin slope and foreground sit at z -40, -26,
 *   -15 and -1.5, each plane sized to fill the frame from the farthest camera
 *   position, so a moving camera slides them past each other.
 * - The cabin window gets an additive radial-gradient glow that flickers,
 *   and three soft mist bands drift between the layers.
 * - Three shots with fade transitions: a wide push in, a long-lens close-up on
 *   the cabin (the foreground fades out of the way), and a pull back.
 *
 *   node examples/ts/paper-valley.ts > paper-valley.json
 *   motion-sdk render paper-valley.json --export film
 *
 * The texture paths are site-absolute (/showcase/...): the docs serve them
 * from apps/docs/public. To render with the CLI from the repo root, point them
 * at that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, type Camera, type Keyframe, type Node } from "@motion-sdk/scene";

export const ASSETS = "/showcase/paper-valley";

const FOV = 40;
const ASPECT = 16 / 9;
const FARTHEST_CAMERA_Z = 14;
const MARGIN = 1.35;
const BACKGROUND = "#141733" as const;

/** A 16:9 plane at depth `z` that fills the frame from the farthest camera, with room to move. */
function planeSize(z: number): [number, number] {
  const h = 2 * (FARTHEST_CAMERA_Z - z) * Math.tan(((FOV / 2) * Math.PI) / 180) * MARGIN;
  return [+(h * ASPECT).toFixed(3), +h.toFixed(3)];
}

const LAYERS = [
  { id: "sky", file: "sky.jpg", z: -40 },
  { id: "hills", file: "hills.png", z: -26 },
  { id: "cabin", file: "cabin.png", z: -15 },
  { id: "foreground", file: "foreground.png", z: -1.5 },
];

const nodes: Record<string, Node> = {};
for (const { id, z } of LAYERS) {
  nodes[`layer_${id}`] = { transform: { position: [0, 0, z] }, mesh: { geometry: { plane: { size: planeSize(z) } }, material: id, cast_shadows: false, receive_shadows: false } };
}

// The cabin window sits at (0.39, 0.656) of the cabin layer, from the top left.
const [cabinW, cabinH] = planeSize(-15);
const win: [number, number] = [+((0.39 - 0.5) * cabinW).toFixed(3), +((0.5 - 0.656) * cabinH).toFixed(3)];
nodes.window_glow = { transform: { position: [win[0], win[1], -14.9] }, mesh: { geometry: { plane: { size: [1.6, 1.6] } }, material: "glow", cast_shadows: false } };

// Mist bands just in front of the sky, hills and cabin layers.
const MIST: [number, number][] = [[-33, -4.5], [-21, -6.2], [-8, -7]];
MIST.forEach(([z, y], i) => {
  const [w, h] = planeSize(z);
  nodes[`mist_${i}`] = { transform: { position: [0, y, z + 0.1] }, mesh: { geometry: { plane: { size: [w, +(h * 0.28).toFixed(3)] } }, material: "mist", cast_shadows: false } };
});
const drift = (i: number, dx: number): Keyframe[] => {
  const [z, y] = MIST[i];
  return [{ t: 0, value: [-dx, y, z + 0.1], easing: "linear" }, { t: 13, value: [dx, y, z + 0.1], easing: "linear" }];
};

const cam = (position: [number, number, number], fov = FOV): Camera => ({ position, target: [position[0], position[1], position[2] - 10], fov });
const [cx, cy] = [+win[0].toFixed(2), +win[1].toFixed(2)];
const sine = "ease_in_out_sine" as const;
const fade = { fade: { duration: 0.5, color: BACKGROUND } };

const scene = defineScene({
  seed: 11,
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { solid: BACKGROUND } },
  textures: {
    ...Object.fromEntries(LAYERS.map(({ id, file }) => [id, { src: `${ASSETS}/${file}`, size: 2048 }])),
    glow: { src: "radial-gradient(at 50% 50%, #ffcf7a, #ffb34700 70%)", size: 256 },
    mist: { src: "linear-gradient(180deg, #aab6e000, #aab6e0aa 50%, #aab6e000)", size: 256 },
  },
  materials: {
    ...Object.fromEntries(LAYERS.map(({ id }) => [id, { map: { texture: id }, unlit: true, double_sided: true }])),
    glow: { map: { texture: "glow" }, unlit: true, blend: "add", opacity: 0.9, double_sided: true },
    mist: { map: { texture: "mist" }, unlit: true, double_sided: true, opacity: 0.3 },
  },
  nodes,
  camera: cam([0, 0, 10]),
  post: { vignette: 0.35, bloom: 0.25, bloom_threshold: 0.9, msaa: 4, grain: 0.05 },
  timeline: {
    duration: 13,
    loop: "once",
    tracks: {
      flicker: {
        target: "window_glow",
        property: "opacity",
        keyframes: [[0, 0.75], [1.7, 1], [3.1, 0.8], [4.9, 1], [6.5, 0.78], [8.2, 1], [10, 0.8], [13, 0.95]].map(([t, value]) => ({ t, value, easing: sine })),
      },
      // The foreground would fill the frame in the close-up, so it steps aside for shot 2.
      foreground_out: {
        target: "layer_foreground",
        property: "opacity",
        keyframes: [[0, 1], [4.7, 1], [5.3, 0], [8.7, 0], [9.3, 1], [13, 1]].map(([t, value]) => ({ t, value, easing: "linear" as const })),
      },
      drift_0: { target: "mist_0", property: "position", keyframes: drift(0, 3) },
      drift_1: { target: "mist_1", property: "position", keyframes: drift(1, -3) },
      drift_2: { target: "mist_2", property: "position", keyframes: drift(2, 1.5) },
    },
  },
  shots: [
    { name: "wide push", duration: 5, camera: cam([-2.5, 0.6, 13]), to: cam([2, 1.2, 5.5]), easing: sine },
    { name: "cabin close", duration: 4, camera: cam([cx - 5, cy + 1.2, 6], 30), to: cam([cx - 0.4, cy + 0.5, 4], 15), easing: sine, transition: fade },
    { name: "pull back", duration: 4, camera: cam([cx + 1, cy + 0.4, 3], 20), to: cam([0, 3.2, 13.5], 40), easing: sine, transition: fade },
  ],
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080, seamless_loop: false },
    poster: { format: "png", frame_time: 2.5, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

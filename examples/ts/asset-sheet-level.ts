/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). Every picture in it was cut from one asset sheet
 * generated with Nano Banana 3; see
 * apps/docs/public/showcase/asset-sheet-level/LICENSE.md for the prompt and
 * how examples/gen/gen_asset_sheet_level.py sliced it.
 *
 * Asset sheet level: one generated sheet (a robot, two crate faces, a grass
 * tile, a tree and a boulder) stood up as a small 3D level with physics.
 *
 * - The robot, the trees and the boulders are cut-outs on cylindrical
 *   billboards, so they turn to face the camera like sprites in a 2.5D game,
 *   with `alpha_cutoff` so their shadows have the right holes.
 * - The crates are real boxes with the sheet's crate faces on every side,
 *   stacked in a pyramid as dynamic box bodies (the metal ones are heavier).
 * - The robot is a heavy box body: it drives in on keyframes, is released
 *   with its speed plus a shove, ploughs into the stack and brakes on its
 *   friction while the crates tumble. Physics is simulated once when the
 *   scene loads, so it scrubs.
 * - The ground is the sheet's grass tile, repeated.
 *
 *   node examples/ts/asset-sheet-level.ts > asset-sheet-level.json
 *   motion-sdk render asset-sheet-level.json --export film
 *
 * The texture paths are site-absolute (/showcase/...): the docs serve them
 * from apps/docs/public. To render with the CLI from the repo root, point them
 * at that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, key, track, type Node, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/asset-sheet-level";

const DURATION = 9;
const CRATE = 0.8;

const nodes: Record<string, Node> = {
  ground: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [60, 30] } }, material: "grass", receive_shadows: true } },
};

// A pyramid of crates, 4 + 3 + 2 + 1, every third one metal.
let n = 0;
for (let row = 0; row < 4; row++) {
  for (let i = 0; i < 4 - row; i++) {
    const metal = n % 3 === 1;
    nodes[`crate_${n}`] = {
      transform: { position: [+(0.6 + (i - (3 - row) / 2) * (CRATE + 0.02)).toFixed(3), +(CRATE / 2 + row * CRATE).toFixed(3), 0] },
      mesh: { geometry: { box: { size: [CRATE, CRATE, CRATE] } }, material: metal ? "crate_metal" : "crate_wood", cast_shadows: true, receive_shadows: true },
      body: { shape: { box: { size: [CRATE, CRATE, CRATE] } }, mass: metal ? 1.6 : 1, friction: 0.45, bounce: 0.2 },
    };
    n++;
  }
}

// Trees and boulders as billboards around the play area: [kind, x, z, height].
const PROPS: [string, number, number, number][] = [
  ["tree", -6.5, -4.5, 3.4], ["tree", -2.2, -6.5, 3.9], ["tree", 3.4, -5.2, 3.6], ["tree", 8.2, -6, 4.1], ["tree", -10, -7, 4.2],
  ["rock", -4.2, -2.4, 1.1], ["rock", 4.6, -2.1, 1.3], ["rock", 9.5, 1.5, 1.2], ["tree", 11.5, -3.5, 3.5], ["rock", -8.6, 1.2, 1.0],
];
const ASPECT: Record<string, number> = { tree: 633 / 696, rock: 587 / 494, robot: 602 / 564 };
PROPS.forEach(([kind, x, z, h], i) => {
  nodes[`${kind}_${i}`] = {
    transform: { position: [x, h / 2, z] },
    mesh: { geometry: { plane: { size: [+(h * ASPECT[kind]).toFixed(3), h] } }, material: kind, billboard: "cylindrical", cast_shadows: true },
  };
});

// The robot is a billboard on a heavy box body. It drives in on keyframes
// (a box body follows its keys until `start`), then is released with its
// speed plus a shove and slides into the stack, braking on its friction.
const ROBOT_H = 1.5;
const RELEASE = 1.6;
const driveKeys = [key(0, [-9, ROBOT_H / 2, 0] as Vec3, "linear"), key(RELEASE, [-4.2, ROBOT_H / 2, 0] as Vec3)];
nodes.robot = {
  transform: { position: [-9, ROBOT_H / 2, 0] },
  mesh: { geometry: { plane: { size: [+(ROBOT_H * ASPECT.robot).toFixed(3), ROBOT_H] } }, material: "robot", billboard: "cylindrical", cast_shadows: true },
  body: { shape: { box: { size: [1.3, ROBOT_H, 1.0] } }, mass: 60, friction: 0.25, bounce: 0.05, start: RELEASE, velocity: [5.5, 0, 0] },
};

const scene = defineScene({
  seed: 21,
  meta: {
    title: "Asset sheet level",
    description: "One Nano Banana 3 asset sheet stood up as a 3D level: billboard robot, trees and rocks, crate boxes that tumble with rigid-body physics when the robot drives through.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: {
      sky: {
        zenith: "#3f7fcf", horizon: "#e6eef2", ground: "#8f9a70", haze: 0.3,
        sun: { azimuth: 40, elevation: 40, color: "#fff2dc", intensity: 1, glow: 0.5, size: 1 },
        clouds: { coverage: 0.3, layers: 2, color: "#ffffff", shade: "#a9b6c8" },
      },
    },
    fog: { color: "#cdd9e3", density: 0.012 },
    reflections: "sky",
  },
  textures: {
    grass: { src: `${ASSETS}/grass.jpg`, size: 1024 },
    crate_wood: { src: `${ASSETS}/crate_wood.jpg` },
    crate_metal: { src: `${ASSETS}/crate_metal.jpg` },
    robot: { src: `${ASSETS}/robot.png` },
    tree: { src: `${ASSETS}/tree.png` },
    rock: { src: `${ASSETS}/rock.png` },
  },
  materials: {
    grass: { map: { texture: "grass", repeat: [30, 15] }, roughness: 0.95 },
    crate_wood: { map: { texture: "crate_wood" }, roughness: 0.8 },
    crate_metal: { map: { texture: "crate_metal" }, roughness: 0.45, metalness: 0.4 },
    // The cut-outs keep their painted shading: unlit, cut out at half alpha.
    robot: { map: { texture: "robot" }, unlit: true, alpha_cutoff: 0.5, double_sided: true },
    tree: { map: { texture: "tree" }, unlit: true, alpha_cutoff: 0.5, double_sided: true },
    rock: { map: { texture: "rock" }, unlit: true, alpha_cutoff: 0.5, double_sided: true },
  },
  nodes,
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  lighting: {
    rig: null,
    shadows: { softness: 0.8, strength: 0.8, cascades: 2, distance: 30 },
    lights: {
      sun: { directional: { direction: [-0.5, -0.8, -0.45], intensity: 2.2, color: "#fff4e2", cast_shadows: true } },
      sky: { ambient: { intensity: 0.45, color: "#cfdcf0" } },
    },
  },
  camera: { position: [-4.2, 2.5, 9.6], target: [-2.2, 1.0, 0], fov: 38 },
  post: { tone_mapping: "aces", exposure: 0.9, bloom: 0.08, vignette: 0.2, msaa: 4 },
  timeline: {
    duration: DURATION,
    loop: "once", // physics does not rewind; the X cut fades in and out
    tracks: {
      drive: track("robot", "position", driveKeys),
      // A slow 3/4 truck that follows the action from left to right.
      cam: track("$camera", "position", [key(0, [-4.2, 2.5, 9.6]), key(3, [-1.2, 2.2, 8.4]), key(DURATION, [1.6, 3.1, 10.4])], { curve: "smooth" }),
      look: track("$camera", "look_at", [key(0, [-2.2, 1.0, 0]), key(3, [0, 0.9, 0]), key(DURATION, [1.0, 0.7, 0])], { curve: "smooth" }),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 3.4, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

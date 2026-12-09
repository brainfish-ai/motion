/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The character art is a sprite sheet generated with
 * Nano Banana 3; see apps/docs/public/showcase/clay-robot-turnaround/LICENSE.md
 * for the prompt and how the sheet was sliced.
 *
 * Clay robot turnaround: one generated 8-view turnaround sheet becomes a
 * character you can walk around.
 *
 * - Angle flipbook: the sheet is a 4 x 2 atlas (front, then counter-clockwise
 *   seen from above), used as `flipbook(..., { by: "angle" })`, so each plane
 *   shows the view that matches where the camera is around it.
 * - Cylindrical billboards: every plane turns about its up axis to face the
 *   camera and never goes edge-on, while the flipbook still picks the view
 *   from the plane's own yaw. Eight robots stand on a ring facing out, so the
 *   orbiting camera sees front, side and back views at once; the hero on the
 *   pedestal spins twice in 12 seconds.
 * - `alpha_cutoff` cuts the keyed background out of the atlas.
 *
 *   node examples/ts/clay-robot-turnaround.ts > clay-robot-turnaround.json
 *   motion-sdk render clay-robot-turnaround.json --export film
 *
 * The texture path is site-absolute (/showcase/...): the docs serve it from
 * apps/docs/public. To render with the CLI from the repo root, point it at
 * that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, flipbook, type Node } from "@motion-sdk/scene";

export const ASSETS = "/showcase/clay-robot-turnaround";

const RING = 8;
const RADIUS = 3.7;
const rad = (deg: number) => (deg * Math.PI) / 180;

const nodes: Record<string, Node> = {
  grass: { transform: { position: [0, -0.02, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [300, 300] } }, material: "grass" } },
  plaza: { transform: { position: [0, 0.03, 0] }, mesh: { geometry: { cylinder: { radius: 5.2, height: 0.06, segments: 64 } }, material: "cobble" } },
  pedestal: { transform: { position: [0, 0.3, 0] }, mesh: { geometry: { cylinder: { radius: 0.9, height: 0.5, segments: 48 } }, material: "pedestal" } },
  // The hero on the pedestal: its yaw is keyed, so the flipbook walks it through all eight views.
  hero: { transform: { position: [0, 2.1, 0] }, mesh: { geometry: { plane: { size: [3.4, 3.4] } }, material: "robot", billboard: "cylindrical", cast_shadows: false } },
};

// Eight robots on a ring, each facing out from the centre.
for (let i = 0; i < RING; i++) {
  const yaw = (i * 360) / RING;
  nodes[`robot_${i}`] = {
    transform: { position: [RADIUS * Math.sin(rad(yaw)), 1.21, RADIUS * Math.cos(rad(yaw))], rotation: [0, yaw, 0] },
    mesh: { geometry: { plane: { size: [2.4, 2.4] } }, material: "robot", billboard: "cylindrical", cast_shadows: false },
  };
}

// A loose ring of round trees around the plaza.
for (let i = 0; i < 10; i++) {
  const angle = rad((i + 0.5) * 36);
  const r = 15 + (i % 3) * 2;
  const [x, z] = [r * Math.sin(angle), r * Math.cos(angle)];
  const h = 1.6 + 0.4 * (i % 4);
  nodes[`trunk_${i}`] = { transform: { position: [x, h / 2, z] }, mesh: { geometry: { cylinder: { radius: 0.16, height: h, segments: 8 } }, material: "trunk" } };
  nodes[`crown_${i}`] = { transform: { position: [x, h + 0.8, z] }, mesh: { geometry: { sphere: { radius: 1.15 + 0.15 * (i % 3) } }, material: i % 4 === 0 ? "leaf_autumn" : "leaf" } };
}

const scene = defineScene({
  seed: 9,
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: {
      sky: {
        zenith: "#8fb8e8", horizon: "#ffe3c4", ground: "#8fae6a",
        sun: { azimuth: 120, elevation: 35, size: 1, intensity: 2.5, glow: 0.4 },
        clouds: { coverage: 0.3, speed: 0.01 },
        haze: 0.3,
      },
    },
    reflections: "sky",
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.5,
    shadows: { softness: 2.5, strength: 0.5, distance: 60 },
    lights: { sun: { directional: { direction: [-0.5, -0.75, -0.4], intensity: 2.4, color: "#fff0d8", cast_shadows: true } } },
  },
  textures: { turnaround: { src: `${ASSETS}/turnaround.png`, size: 2048 } },
  materials: {
    robot: { map: flipbook("turnaround", 4, 2, { by: "angle" }), alpha_cutoff: 0.5, roughness: 0.9, metalness: 0, double_sided: true },
    cobble: { color: "#d9c7a8", roughness: 0.9 },
    grass: { color: "#8fae6a", roughness: 1 },
    pedestal: { color: "#efe4d0", roughness: 0.6 },
    trunk: { color: "#6b4c3a", roughness: 0.9 },
    leaf: { color: "#5f9a58", roughness: 0.85 },
    leaf_autumn: { color: "#e0a24a", roughness: 0.85 },
  },
  nodes,
  camera: { position: [0, 4.6, 15.5], target: [0, 1.5, 0], fov: 24, move: { preset: "orbit", duration: 12, easing: "linear" } },
  post: { vignette: 0.25, bloom: 0.06, msaa: 4, grain: 0.03 },
  timeline: {
    duration: 12,
    loop: "loop",
    tracks: {
      spin: { target: "hero", property: "rotation", keyframes: [{ t: 0, value: [0, 0, 0], easing: "linear" }, { t: 12, value: [0, 720, 0], easing: "linear" }] },
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 0.8, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

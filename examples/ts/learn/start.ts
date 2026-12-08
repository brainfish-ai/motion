/**
 * The /start page's first scene: a glossy orb bouncing on a spring above a
 * soft floor, with a slow orbiting camera.
 *
 *   npx tsx scene.ts > scene.json
 *   motion-sdk render scene.json -t 1.2 -o frame.png
 */
import { defineScene, key, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.5, 6.5], target: [0, 1, 0], fov: 35, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "studio_soft" },
  environment: { background: { solid: "#0a0a0a" }, fog: { color: "#0a0a0a", density: 0.08 } },
  post: { tone_mapping: "agx", bloom: 0.3 },
  materials: {
    orb: { preset: "glossy_plastic", color: "#3d7bff" },
    floor: { preset: "matte_clay", color: "#15161a" },
  },
  nodes: {
    floor: { mesh: { geometry: { plane: { size: [120, 120] } }, material: "floor", receive_shadows: true }, transform: { rotation: [-90, 0, 0] } },
    orb: { mesh: { geometry: { sphere: { radius: 0.5 } }, material: "orb", cast_shadows: true }, transform: { position: [0, 0.5, 0] } },
  },
  timeline: {
    duration: 4,
    loop: "loop",
    tracks: {
      bounce: track("orb", "position", [
        key(0, [0, 0.5, 0], "ease_out_cubic"),
        key(1, [0, 1.8, 0], "ease_in_cubic"),
        key(2, [0, 0.5, 0], "ease_out_cubic"),
        key(3, [0, 1.8, 0], "ease_in_cubic"),
        key(4, [0, 0.5, 0]),
      ]),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;

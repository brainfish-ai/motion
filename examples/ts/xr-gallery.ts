/**
 * A small WebXR gallery: three pieces on plinths around you at standing
 * height, plus the controller and hand rig from `defineXRScene`. Pull a
 * trigger (or pinch) and the centre orb lights up: the XR player sends
 * `xr_select` to the scene's state machine. Writes examples/xr-gallery.json:
 *
 *   node examples/ts/xr-gallery.ts > examples/xr-gallery.json
 *
 * Play it with `createXRPlayer` from `@motion-sdk/core/xr` (see the
 * playground's xr.html). Units are meters, floor at y = 0.
 */
import { key, mesh, track, type Node } from "@motion-sdk/scene";
import { defineXRScene, type XREvent } from "@motion-sdk/scene/xr";

const plinth = (x: number, z: number): Node => ({
  transform: { position: [x, 0.45, z] },
  mesh: mesh({ rounded_box: { size: [0.5, 0.9, 0.5], radius: 0.03 } }, { material: "stone" }),
});

const select: XREvent = "xr_select";

export const scene = defineXRScene({
  canvas: { width: 1280, height: 720, fps: 60 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1d2433", outer: "#07090f" } } },
  post: { bloom: 0.4, vignette: 0, tone_mapping: "neutral" },
  materials: {
    floor: { color: "#1a1e27", roughness: 0.9 },
    stone: { color: "#c9c4bb", roughness: 0.8 },
    chrome: { preset: "chrome" },
    glow: { color: "#5eead4", emissive: "#5eead4", emissive_intensity: 0.5 },
    gold: { preset: "gold" },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [12, 12] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    plinth_left: plinth(-1.2, -1.6),
    plinth_mid: plinth(0, -2),
    plinth_right: plinth(1.2, -1.6),
    knot: { transform: { position: [-1.2, 1.25, -1.6] }, mesh: mesh({ torus: { radius: 0.2, tube: 0.06 } }, { material: "gold" }) },
    orb: { transform: { position: [0, 1.25, -2] }, mesh: mesh({ sphere: { radius: 0.22 } }, { material: "glow" }) },
    cube: { transform: { position: [1.2, 1.25, -1.6], rotation: [35, 45, 0] }, mesh: mesh({ box: { size: [0.3, 0.3, 0.3] } }, { material: "chrome" }) },
  },
  timeline: {
    duration: 8,
    loop: "loop",
    tracks: {
      knot_spin: track("knot", "rotation", [key(0, [0, 0, 0], "linear"), key(8, [360, 720, 0])]),
      cube_spin: track("cube", "rotation", [key(0, [35, 45, 0], "linear"), key(8, [35, 405, 0])]),
      orb_bob: track("orb", "position", [key(0, [0, 1.25, -2]), key(4, [0, 1.35, -2]), key(8, [0, 1.25, -2])]),
    },
  },
  state_machines: {
    orb: {
      initial: "idle",
      states: {
        idle: {},
        lit: { set: [{ target: "glow", property: "emissive_intensity", value: 4 }] },
      },
      transitions: [
        { from: "idle", to: "lit", trigger: { event: { name: select } }, duration: 0.15, easing: "ease_out_cubic" },
        { from: "lit", to: "idle", trigger: { event: { name: select } }, duration: 0.4 },
      ],
    },
  },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

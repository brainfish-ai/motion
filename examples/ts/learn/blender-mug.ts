/**
 * Learn: "From Blender to Motion SDK". The mug and saucer were modelled by
 * examples/learn/blender/mug.py (Blender's Python API) and exported as one
 * glTF file. Motion SDK gives each named part a material, adds steam and a
 * slow orbit, and renders it.
 *
 *   python examples/learn/blender/mug.py mug.glb
 *   npx tsx examples/ts/learn/blender-mug.ts > mug.json   # next to mug.glb
 *   motion-sdk render mug.json -t 3 -o mug.png
 */
import { defineScene, mesh, type Node } from "@motion-sdk/scene";

/** The glTF file from Blender, relative to the scene JSON. */
export const MUG = "mug.glb";

/** One node per Blender object, each with its own material. */
const part = (name: string, material: string): Node => ({
  parent: "mug",
  mesh: { geometry: { model: { src: MUG, mesh: name } }, material, cast_shadows: true, receive_shadows: true },
});

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 2.4, 3.9], target: [0, 0.45, 0], fov: 34, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "golden_hour" },
  environment: { background: { radial_gradient: { inner: "#2a2420", outer: "#0a0908" } } },
  post: { tone_mapping: "agx", bloom: 0.25, vignette: 0.35 },
  materials: {
    glaze: { preset: "ceramic", color: "#e9e3d8" },
    coffee: { preset: "glossy_plastic", color: "#3b2416", roughness: 0.15 },
    table: { preset: "matte_clay", color: "#5a4636" },
  },
  nodes: {
    table: { mesh: mesh({ plane: { size: [20, 20] } }, { material: "table", receive_shadows: true }), transform: { rotation: [-90, 0, 0] } },
    mug: { transform: { position: [0, 0.06, 0], rotation: [0, -30, 0] } },
    body: part("Mug", "glaze"),
    handle: part("Handle", "glaze"),
    saucer: part("Saucer", "glaze"),
    coffee: part("Coffee", "coffee"),
    steam: { transform: { position: [0, 1.05, 0] }, particles: { preset: "smoke", count: 60, lifetime: 3, size: 0.12, speed: 0.25, emitter: { sphere: { radius: 0.18 } } } },
  },
  timeline: { duration: 8, loop: "loop" },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;

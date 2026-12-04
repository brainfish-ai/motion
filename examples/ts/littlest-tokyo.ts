/**
 * HAND-AUTHORED scene (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Littlest Tokyo: a port of the three.js "animation / keyframes" example
 * (https://threejs.org/examples/#webgl_animation_keyframes) to a typed
 * Motion SDK scene. Same model, same framing, the same 10 s keyframe clip
 * (the train, the shop sign, the fans) on a looping timeline, baked ambient
 * occlusion on the second UV set, and the 4096 px texture atlas kept at full
 * size so it holds up when you orbit in close.
 *
 * Model: "Littlest Tokyo" by Glen Fox
 * (https://artstation.com/artwork/1AGwX), CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/). Converted for this demo:
 * Draco decoded, meshes named by material, images split out, vertex data
 * quantized (KHR_mesh_quantization). See apps/docs/public/showcase/littlest-tokyo/LICENSE.md.
 *
 * Camera framing, model placement and sun direction follow the three.js
 * example (MIT, Copyright 2010-2025 three.js authors).
 *
 *   node examples/ts/littlest-tokyo.ts
 */
import { defineScene, type Material, type Node, type Scene, type Vec3 } from "@motion-sdk/scene";

/** Where the converted model and its textures live on the docs site. */
export const TOKYO = "/showcase/littlest-tokyo";

/** The glTF materials (each mesh is named `mat_<material>`), with their glTF PBR factors. */
const PARTS: Record<string, Material> = {
  normal: { roughness: 0.89, map: { texture: "base" }, occlusion_map: { texture: "ao" } },
  metalmat: { roughness: 0.65, metalness: 1, map: { texture: "base" }, occlusion_map: { texture: "ao" } },
  Plastic_Soft: { roughness: 0.65, map: { texture: "base" }, occlusion_map: { texture: "ao" } },
  paintmat: { roughness: 0.45, map: { texture: "base" }, occlusion_map: { texture: "ao" } },
  glassmat: { roughness: 0.05, map: { texture: "base" }, occlusion_map: { texture: "ao" } },
  Material_5511: { roughness: 0.89, map: { texture: "base" } },
  // Cut-out parts (glTF MASK: leaves, wires, signs) and see-through ones
  // (BLEND: shop glass, the lantern glow). The file marks every material
  // double-sided; only the single-sheet cut-outs need it here (blended
  // parts always draw both sides, and the closed opaque meshes look the
  // same culled while rasterizing about a third faster in software).
  alpha_glass: { roughness: 0.05, map: { texture: "alpha" }, occlusion_map: { texture: "ao" } },
  Material_5512: { roughness: 0.89, map: { texture: "alpha" }, occlusion_map: { texture: "ao" } },
  alpha: { roughness: 0.3, metalness: 1, alpha_cutoff: 0.369, double_sided: true, map: { texture: "alpha" }, occlusion_map: { texture: "ao" } },
  Material_5516: { roughness: 0.89, alpha_cutoff: 0.413, double_sided: true, map: { texture: "alpha" }, occlusion_map: { texture: "ao" } },
  alpha_0: { roughness: 1, alpha_cutoff: 0.514, double_sided: true, map: { texture: "alpha" } },
  Material_5518: { roughness: 1, map: { texture: "alpha" }, opacity: 0.05, emissive: "#d39e8f", emissive_intensity: 1 },
  glass_transp: { roughness: 0.05, color: "#1a2a22", opacity: 0.67 },
  // Lit shop interiors behind the windows.
  interiors: { roughness: 0.89, map: { texture: "interiors" }, emissive: "#ffffff", emissive_intensity: 0.1, emissive_map: { texture: "interiors" } },
  outline: { roughness: 1, color: "#1e1812" },
};

/**
 * The diorama as one node per glTF material, all on the model's own clip.
 * `look` overrides material fields per part (the after-dark variant lights
 * the interiors), `at` places it (three.js: position (1, 1, 0), scale 0.01).
 */
export function tokyo(look: Partial<Record<keyof typeof PARTS, Partial<Material>>> = {}, at: Vec3 = [1, 1, 0]) {
  const materials: Record<string, Material> = {};
  const nodes: Record<string, Node> = {
    tokyo: { transform: { position: at, scale: [0.01, 0.01, 0.01] } },
  };
  for (const [name, m] of Object.entries(PARTS)) {
    materials[`tokyo_${name}`] = { ...m, ...look[name] };
    nodes[`tokyo_${name}`] = {
      parent: "tokyo",
      mesh: {
        geometry: { model: { src: `${TOKYO}/littlest-tokyo.glb`, mesh: `mat_${name}`, animation: {} } },
        material: `tokyo_${name}`,
        cast_shadows: name !== "Material_5518" && name !== "glass_transp",
        receive_shadows: true,
      },
    };
  }
  const textures = {
    // The 4096 px atlas: every texture shares the largest `size` asked for.
    base: { src: `${TOKYO}/base.jpg`, size: 4096 },
    alpha: { src: `${TOKYO}/alpha.png` },
    interiors: { src: `${TOKYO}/interiors.jpg` },
    ao: { src: `${TOKYO}/ao.jpg` },
  };
  return { materials, nodes, textures };
}

/** The three.js example's camera, and orbit limits for the live demo. */
export const VIEW = { position: [5, 2, 8] as Vec3, target: [0, 0.7, 0] as Vec3, fov: 40 };

const city = tokyo();
export const scene: Scene = defineScene({
  meta: { title: "Littlest Tokyo", description: "Port of the three.js keyframe animation example. Model by Glen Fox, CC BY 4.0." },
  canvas: { width: 1600, height: 900, fps: 30 },
  camera: { ...VIEW, near: 0.05, far: 100 },
  environment: {
    // three.js draws the page colour behind a transparent canvas.
    background: { solid: "#e2e0e0" },
    // Lit and reflected by a sky like the example's (Sky -> PMREM): low sun
    // at elevation 11, azimuth -55 in three.js terms.
    reflections: "sky",
    sky: { zenith: "#2f5fc4", horizon: "#c9dcf2", ground: "#5b5550", haze: 0.3, clouds: null, sun: { azimuth: 235, elevation: 11, color: "#ffd9a8", glow: 0.8 } },
  },
  lighting: {
    rig: null,
    lights: {
      // The example lights the model with a sky environment only; the baked
      // occlusion does the shading. Same sun direction, plus soft sky fill.
      sun: { directional: { direction: [0.8, -0.19, -0.56], color: "#fff4e6", intensity: 1.6, cast_shadows: true } },
      sky: { ambient: { color: "#cfe0ff", intensity: 1.1 } },
    },
    shadows: { softness: 1.5, strength: 0.8 },
  },
  textures: city.textures,
  materials: city.materials,
  nodes: city.nodes,
  timeline: { duration: 10, loop: "loop", tracks: {} },
  post: { tone_mapping: "aces", msaa: 4, bloom: 0, vignette: 0 },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

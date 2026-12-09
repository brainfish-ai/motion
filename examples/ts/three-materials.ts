/**
 * HAND-AUTHORED scene (written with an AI assistant; not output of the
 * Motion scene model). The textures were generated with Nano Banana 3; see
 * apps/docs/public/showcase/three-materials/LICENSE.md for the prompts and
 * examples/gen/gen_three_materials_maps.py for how they were packed.
 *
 * Three materials, one light: for each material Nano Banana 3 drew a
 * tileable colour texture, then the normal map and the roughness map from
 * that texture. They go on a sphere (hammered copper), a torus knot (worn
 * leather) and a crate (painted wood) as `map`, `normal_map` and
 * `metallic_roughness_map`.
 *
 * - One point light circles the three objects; there is no environment map,
 *   only a dim ambient fill, so every highlight and dent comes from the maps
 *   catching that one light.
 * - Each object turns once and the camera sways, so the 12 second film
 *   loops.
 *
 *   node examples/ts/three-materials.ts > three-materials.json
 *   motion-sdk render three-materials.json --export film
 *
 * The texture paths are site-absolute (/showcase/...): the docs serve them
 * from apps/docs/public. To render with the CLI from the repo root, point them
 * at that folder, e.g. `sed 's#"/showcase/#"apps/docs/public/showcase/#'`.
 */
import { defineScene, key, track, type Vec3 } from "@motion-sdk/scene";

export const ASSETS = "/showcase/three-materials";

const DURATION = 12;
const smooth = { curve: "smooth" as const };
const linear = { curve: "linear" as const };

// The light's loop: a tilted circle around the group, low at the front so it
// rakes across the surfaces, higher at the back. First key = last key.
const R = 4.2;
const LIGHT_PATH: [number, Vec3][] = Array.from({ length: 9 }, (_, i) => {
  const a = (i / 8) * 2 * Math.PI;
  return [(i / 8) * DURATION, [+(R * Math.sin(a)).toFixed(3), +(1.9 + 0.9 * Math.cos(a + 0.8)).toFixed(3), +(2.6 * Math.cos(a) + 0.4).toFixed(3)]];
});

const spin = (id: string, axis: Vec3, turns: number) =>
  track(id, "rotation", [key(0, [0, 0, 0] as Vec3), key(DURATION, axis.map((v) => v * 360 * turns) as Vec3)], linear);

// Every material gets its colour, normal and metal/roughness texture.
const textures: Record<string, { src: string; size: number }> = {};
const pbr = (m: string, extra: Record<string, unknown>) => {
  for (const [k, f] of [["", ""], ["_normal", "_normal"], ["_mr", "_mr"]]) textures[m + k] = { src: `${ASSETS}/${m}${f}.jpg`, size: 1024 };
  return { normal_map: { texture: `${m}_normal`, ...extra }, map: { texture: m, ...extra }, metallic_roughness_map: { texture: `${m}_mr`, ...extra } };
};

const scene = defineScene({
  seed: 5,
  meta: {
    title: "Three materials, one light",
    description: "Nano Banana 3 colour, normal and roughness maps for copper, leather and painted wood on a sphere, a torus knot and a crate, lit by one moving point light.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: { background: { solid: "#0a0b0e" }, reflections: "none" },
  textures,
  materials: {
    copper: { ...pbr("copper", { repeat: [2, 1] }), normal_scale: 1.2, roughness: 0.75, metalness: 1 },
    leather: { ...pbr("leather", { repeat: [8, 1] }), normal_scale: 2, roughness: 1, metalness: 0 },
    crate: { ...pbr("crate", {}), normal_scale: 1.5, roughness: 1, metalness: 0 },
    floor: { color: "#16171b", roughness: 0.85, metalness: 0 },
  },
  nodes: {
    floor: { transform: { position: [0, -1.1, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [200, 200] } }, material: "floor", receive_shadows: true } },
    sphere: { transform: { position: [-3.1, 0, 0] }, mesh: { geometry: { sphere: { radius: 1.05 } }, material: "copper", cast_shadows: true } },
    knot: { transform: { position: [0, 0.05, 0] }, mesh: { geometry: { torus_knot: { radius: 0.78, tube: 0.27 } }, material: "leather", cast_shadows: true } },
    crate: { transform: { position: [3.1, -0.15, 0] }, mesh: { geometry: { box: { size: [1.9, 1.9, 1.9] } }, material: "crate", cast_shadows: true } },
    light: { transform: { position: LIGHT_PATH[0][1] } },
  },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#7d8bb0", intensity: 0.12 } },
      key: { point: { parent: "light", position: [0, 0, 0], color: "#ffe2bf", intensity: 30, range: 12 } },
    },
  },
  camera: { position: [-0.6, 1.5, 8.6], target: [0, -0.1, 0], fov: 40 },
  post: { vignette: 0.3, bloom: 0.2, bloom_threshold: 0.9, msaa: 4, grain: 0.02 },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      light: track("light", "position", LIGHT_PATH.map(([t, p]) => key(t, p)), smooth),
      sphere: spin("sphere", [0, 1, 0], 1),
      knot: spin("knot", [0, 0, 1], -1),
      crate: spin("crate", [0, 1, 0], -1),
      cam: track("$camera", "position", [key(0, [-0.6, 1.5, 8.6]), key(6, [0.6, 1.2, 8.2]), key(DURATION, [-0.6, 1.5, 8.6])], smooth),
    },
  },
  exports: {
    film: { preset: "x_16x9", format: "mp4", fps: 30, width: 1920, height: 1080 },
    poster: { format: "png", frame_time: 1.5, width: 1920, height: 1080 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

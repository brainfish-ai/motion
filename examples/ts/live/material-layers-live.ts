/**
 * HAND-AUTHORED live example for the docs (Materials: Layers).
 *
 * Velvet (sheen), glazed ceramic (specular) and satin lacquer
 * (clearcoat_roughness). Each slider patches one material field, so the
 * change shows on the next frame. Drag to orbit and watch the sheen gather at
 * grazing angles.
 */
import { defineScene, key, track } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 1.1, 5.2], target: [0, 0.55, 0], fov: 34 },
  environment: { background: { radial_gradient: { inner: "#2b2f3a", outer: "#111318" } }, reflections: "studio" },
  lighting: { rig: "studio_soft", shadows: { softness: 1.6, strength: 0.6 }, lights: { key: { directional: { direction: [-0.6, -1, -0.5], intensity: 1.2, cast_shadows: true } } } },
  materials: {
    velvet: { color: "#3b1d5e", roughness: 1, sheen: 1, sheen_color: "#e7b8ff", sheen_roughness: 0.4 },
    glaze: { color: "#c2562f", roughness: 0.3, specular: 1 },
    lacquer: { color: "#0f3d2e", roughness: 0.6, clearcoat: 1, clearcoat_roughness: 0.05 },
    floor: { color: "#1c1f27", roughness: 0.85 },
  },
  nodes: {
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [12, 12] } }, material: "floor", cast_shadows: false } },
    velvet: { transform: { position: [-1.7, 0.6, 0] }, mesh: { geometry: { sphere: { radius: 0.6, segments: 64 } }, material: "velvet" } },
    glaze: { transform: { position: [0, 0.6, 0] }, mesh: { geometry: { rounded_box: { size: [1, 1.2, 1], radius: 0.28 } }, material: "glaze" } },
    lacquer: { transform: { position: [1.7, 0.62, 0] }, mesh: { geometry: { torus_knot: { radius: 0.38, tube: 0.13 } }, material: "lacquer" } },
  },
  timeline: {
    duration: 12,
    tracks: { spin: track("lacquer", "rotation", [key(0, [0, 0, 0]), key(12, [0, 360, 0])]) },
  },
  post: { tone_mapping: "agx", msaa: 4 },
});

/** Sliders under the stage (apps/docs/lib/live.ts): each patches `path`. */
export const live = {
  hint: "Drag to orbit. Each slider patches one material field.",
  orbit: { position: [0, 1.1, 5.2] as [number, number, number], target: [0, 0.55, 0] as [number, number, number], fov: 34, minDistance: 2.5, maxDistance: 9, maxPolar: 88 },
  controls: [
    { kind: "range", label: "velvet sheen", path: "/materials/velvet/sheen", min: 0, max: 1, value: 1 },
    { kind: "range", label: "sheen roughness", path: "/materials/velvet/sheen_roughness", min: 0.05, max: 1, value: 0.4 },
    { kind: "range", label: "glaze specular", path: "/materials/glaze/specular", min: 0, max: 1, value: 1 },
    { kind: "range", label: "coat roughness", path: "/materials/lacquer/clearcoat_roughness", min: 0, max: 1, value: 0.05 },
  ],
};

export default scene;

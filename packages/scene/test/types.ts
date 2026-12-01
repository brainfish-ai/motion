// Type-level tests: compiled by `tsc -p packages/scene` (never run). Each
// `@ts-expect-error` must fail to compile, or tsc reports the directive as unused.
import type { Easing, Geometry, Light, Material, Node, Scene, Track } from "../src/index.ts";

export const ok = {
  canvas: { width: 1080, height: 1080, fps: 30 },
  environment: { background: { linear_gradient: { from: "#0b0f1a", to: "#1a2b4c", angle: 90 } } },
  materials: { chrome: { preset: "chrome" }, paint: { color: "#ff3366", roughness: 0.4 } },
  nodes: {
    hero: { mesh: { geometry: { torus_knot: {} }, material: "chrome" }, transform: { position: [0, 0.5, 0] } },
    title: { text: { content: "Hello" } },
  },
  timeline: {
    duration: 4,
    tracks: {
      spin: {
        target: "hero",
        property: "rotation",
        keyframes: [
          { t: 0, value: [0, 0, 0] },
          { t: 4, value: [0, 360, 0], easing: { spring: { stiffness: 170, damping: 12 } } },
        ],
      },
    },
  },
} satisfies Scene;

// Typos in field names.
// @ts-expect-error `positon` is not a Transform field.
export const typoField: Node = { transform: { positon: [0, 0, 0] } };
// @ts-expect-error `colour` is not a Material field.
export const typoMaterial: Material = { colour: "#fff" };

// Wrong enum values.
// @ts-expect-error not a material preset.
export const badPreset: Material = { preset: "shiny" };
// @ts-expect-error not an easing.
export const badEasing: Easing = "ease_out_cubical";
// @ts-expect-error not an animatable property.
export const badProperty: Track = { target: "a", property: "positionn", keyframes: [] };

// Wrong shapes.
// @ts-expect-error colors are hex strings.
export const badColor: Material = { color: "red" };
// @ts-expect-error a position is `[x, y, z]`.
export const shortVec: Node = { transform: { position: [0, 1] } };
// @ts-expect-error a geometry is exactly one variant.
export const twoGeometries: Geometry = { sphere: {}, box: {} };
// @ts-expect-error unknown geometry kind.
export const unknownGeometry: Geometry = { spher: {} };
// @ts-expect-error lights are one variant each.
export const badLight: Light = { point: {}, spot: {} };

// Missing required fields.
// @ts-expect-error a track needs `keyframes`.
export const noKeyframes: Track = { target: "a", property: "opacity" };
// @ts-expect-error a keyframe needs `value`.
export const noValue: Track = { target: "a", property: "opacity", keyframes: [{ t: 0 }] };

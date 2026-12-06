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
// @ts-expect-error a track needs a `target`.
export const noTarget: Track = { property: "opacity", keyframes: [] };
// @ts-expect-error a keyframe needs `value`.
export const noValue: Track = { target: "a", property: "opacity", keyframes: [{ t: 0 }] };

// SVG drawings: part ids come from the markup.
import { bones as svgBones, file as svgFile, parts as svgParts, svg as svgNode } from "../src/index.ts";
const face = `<svg viewBox="0 0 10 10"><circle id="head" r="4"/><g id="eyes"><circle id='pupil' r="1"/></g></svg>`;
export const faceNode = svgNode(face, { bones: { eyes: { parent: "head", pivot: [5, 5] } } });
// @ts-expect-error `nose` is not an id in the SVG.
export const faceTypo = svgNode(face, { bones: { nose: {} } });
// @ts-expect-error `hed` is not an id in the SVG.
export const faceParent = svgNode(face, { bones: { eyes: { parent: "hed" } } });
export const faceTarget: "face#pupil" = svgParts("face", faceNode)("pupil");
// @ts-expect-error `ears` is not an id in the SVG.
svgParts("face", face)("ears");
export const faceRig = svgBones(face, { pupil: { parent: "eyes" } });
type HeroIds = "arm" | "leg";
// @ts-expect-error `tail` is not in HeroIds.
svgBones(svgFile<HeroIds>("hero.svg"), { tail: {} });
// @ts-expect-error `smile` is not an id in the SVG.
export const faceMorph = svgNode(face, { morph: { head: ["smile"] } });
// @ts-expect-error `bend` takes a number of degrees.
export const badBend = svgTrack("face#eyes", "bend", [svgKey(0, [0, 0, 1])]);
import { key as svgKey, track as svgTrack } from "../src/index.ts";

// Billboards: typed modes only.
export const billboarded: Node = { mesh: { geometry: { plane: {} }, billboard: "cylindrical" } };
// @ts-expect-error not a billboard mode.
export const badBillboard: Node = { mesh: { geometry: { plane: {} }, billboard: "screen" } };

/**
 * @motion-sdk/scene/model: a small modelling kit for agents. Everything here
 * runs in TypeScript and adds nothing to any engine bundle: build geometry
 * with Blender-style operations, then hand it to the engine as a glTF
 * (`model` geometry with a data URI), which every build with glTF import
 * (the authoring bundle and the native CLI) already loads.
 *
 * ```ts
 * import { lathe, subdivide, box, modelMesh } from "@motion-sdk/scene/model";
 *
 * const vase = lathe([[0, 0], [0.12, 0], [0.16, 0.1], [0.1, 0.3], [0.06, 0.4], [0.09, 0.45]], { segments: 40 });
 * nodes.vase = { mesh: modelMesh(vase, { material: "ceramic" }) };
 * ```
 *
 * Operations: extrude (with bevel and holes), lathe, loft, sweep along a curve,
 * Catmull-Clark subdivision with creases, face extrude/inset, booleans,
 * signed-distance blending (`sdf`), smooth normals with crease angles and a
 * glTF writer. All deterministic: same inputs, same bytes.
 */
export type { V2, V3, M4 } from "./vec.ts";
export * from "./vec.ts";
export type { Poly, Mesh, MeshOptions, Bounds } from "./mesh.ts";
export {
  poly,
  merge,
  weld,
  transform,
  translate,
  deform,
  mirrorX,
  flip,
  bounds,
  measure,
  isWatertight,
  crease,
  creaseHard,
  toMesh,
  fromMesh,
  transformMesh,
  mergeMeshes,
  faceNormal,
  boxUv,
} from "./mesh.ts";
export { area2, triangulate, triangulate3 } from "./triangulate.ts";
export * from "./curves.ts";
export type { Shape2D, ExtrudeOptions, SweepOptions } from "./ops.ts";
export { box, quadSphere, ellipsoid, grid, lathe, loft, sweep, extrude, extrudeFaces, insetFaces, selectFaces } from "./ops.ts";
export { subdivide } from "./subdiv.ts";
export { union, subtract, intersect } from "./csg.ts";
export * from "./sdf.ts";
export type { GlbPart, GlbOptions, GlbTarget, GlbClip, GlbSkin, GlbJoint, GlbJointKeys } from "./glb.ts";
export { toGlb, glbDataUri, base64, quat, jointPositions, skinWeights } from "./glb.ts";
export * from "./scene.ts";
export type { PatchOptions } from "./surface.ts";
export { Surface, patch, ribbon } from "./surface.ts";
export { detailMaps, detailMaterial, detailTexture, pngDataUri, pngRgb, pngRgba } from "./texture.ts";
export type { DetailKind, DetailMaps, DetailMaterial, DetailMaterialOptions, DetailOptions } from "./texture.ts";
export { gltfNodes, readGltf } from "./gltf.ts";
export type { GltfImport, GltfPart } from "./gltf.ts";

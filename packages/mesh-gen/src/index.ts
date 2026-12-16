/**
 * @motion-sdk/mesh-gen — build-time procedural 3D mesh generator and deterministic
 * glTF 2.0 (.glb) asset baker. Dev/authoring only: adds 0 bytes to runtime bundles.
 */
export * from "./rng.ts";
export * from "./organic.ts";
export * from "./architectural.ts";
export * from "./terrain.ts";
export * from "./io.ts";
export {
  box,
  deform,
  ellipsoid,
  grid,
  lathe,
  loft,
  merge,
  mirrorX,
  poly,
  quadSphere,
  sdCapsule,
  sdEllipsoid,
  sdSphere,
  sdSubtract,
  sdUnion,
  subdivide,
  surfaceNets,
  toGlb,
  toMesh,
  transform,
  translation,
  weld,
  type Mesh,
  type Poly,
  type SDF,
  type V2,
  type V3,
} from "@motion-sdk/scene/model";

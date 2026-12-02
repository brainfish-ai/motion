import type { Geometry, Mesh as SceneMesh } from "../generated.ts";
import { glbDataUri, toGlb } from "./glb.ts";
import type { Mesh, MeshOptions, Poly } from "./mesh.ts";
import { toMesh } from "./mesh.ts";

/** A mesh the engine can draw: the glTF it loads, as a `model` geometry with the file embedded. */
export function modelGeometry(m: Poly | Mesh, o: MeshOptions & { name?: string; quantize?: boolean } = {}): Geometry {
  const mesh = "verts" in m ? toMesh(m, o) : m;
  const name = o.name ?? "part";
  return { model: { src: glbDataUri(toGlb([{ name, mesh }], { quantize: o.quantize })) } };
}

/** `mesh()` for modelled geometry: `modelMesh(poly, { material: "paint" })`. */
export function modelMesh(m: Poly | Mesh, o: Omit<SceneMesh, "geometry"> & MeshOptions & { name?: string; quantize?: boolean } = {}): SceneMesh {
  const { crease, uv, name, quantize, ...rest } = o;
  return { geometry: modelGeometry(m, { crease, uv, name, quantize }), ...rest };
}

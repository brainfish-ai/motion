import type { Material, Node, Vec3 } from "../generated.ts";
import type { Mesh, Poly } from "../model/index.ts";
import { boxUv, mat4Mul, modelMesh, toMesh } from "../model/index.ts";

/** One piece of a modelled object: a mesh, the material role it wants, and where copies go. */
export interface Part {
  name: string;
  /** Material role, e.g. `paint`, `glass`, `trim`: mapped to scene material names by {@link partNodes}. */
  role: string;
  mesh: Mesh;
  /** Place copies of the mesh (wheels): position, and rotation in degrees. Default: one at the origin. */
  at?: { position: Vec3; rotation?: Vec3 }[];
  castShadows?: boolean;
}

export const part = (name: string, role: string, geometry: Poly | Mesh, o: { crease?: number; at?: Part["at"] } = {}): Part => ({
  name,
  role,
  mesh: "verts" in geometry ? toMesh(geometry, { crease: o.crease ?? 40 }) : geometry,
  at: o.at,
});

export interface PartNodeOptions {
  /** Prefix for node ids (`car_body`...). */
  id: string;
  /** Material role to scene material name (default: the role itself). */
  materials?: Record<string, string>;
  /** The group node's own transform and extras (position, follow path...). */
  parent?: Node;
}

/**
 * Turn parts into scene nodes under one group node `id`: `{ [id]: group, [id_part]: mesh nodes... }`.
 * Spread the result into your `nodes`.
 */
export function partNodes(parts: Part[], o: PartNodeOptions): Record<string, Node> {
  const out: Record<string, Node> = { [o.id]: { ...(o.parent ?? {}) } };
  for (const p of parts) {
    const material = o.materials?.[p.role] ?? p.role;
    const places = p.at ?? [{ position: [0, 0, 0] as Vec3 }];
    places.forEach((pl, i) => {
      const id = places.length > 1 ? `${o.id}_${p.name}${i}` : `${o.id}_${p.name}`;
      out[id] = {
        parent: o.id,
        mesh: modelMesh(p.mesh, { material, name: p.name, cast_shadows: p.castShadows }),
        transform: { position: pl.position, ...(pl.rotation ? { rotation: pl.rotation } : {}) },
      };
    });
  }
  return out;
}

/** Give the parts with these roles box-projected UVs (`scale` uv units per metre) so a material's `map` can detail them. */
export const withUv = (parts: Part[], roles: string[], scale = 1): Part[] => parts.map((p) => (roles.includes(p.role) ? { ...p, mesh: boxUv(p.mesh, scale) } : p));

/** The total triangle count of parts (each placed copy counts). */
export const partTriangles = (parts: Part[]): number => parts.reduce((n, p) => n + (p.mesh.indices.length / 3) * (p.at?.length ?? 1), 0);

export type { Material };

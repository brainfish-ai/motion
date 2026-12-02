import type { Material, Node, SplatMesh, SplatPart, Vec3 } from "../generated.ts";
import type { Mesh, Poly } from "../model/index.ts";
import { boxUv, eulerDeg, glbDataUri, mat4Mul, modelMesh, toGlb, toMesh, transformMesh, translation } from "../model/index.ts";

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

/**
 * The same parts as one splat model: a `SplatMesh` for `splats.meshes`, so the splat pass samples
 * them (placed copies such as wheels are baked in as `name0`, `name1`...). `look` maps a material
 * role to its splat colour and noise; roles it leaves out are skipped.
 */
export function partSplatMesh(parts: Part[], look: Record<string, Partial<SplatPart>>, o: Partial<Omit<SplatMesh, "src" | "parts">> = {}): SplatMesh {
  const glb: { name: string; mesh: Part["mesh"] }[] = [];
  const named: Record<string, SplatPart> = {};
  for (const p of parts) {
    const l = look[p.role];
    if (!l) continue;
    const places = p.at ?? [{ position: [0, 0, 0] as Vec3 }];
    places.forEach((pl, i) => {
      const name = places.length > 1 ? `${p.name}${i}` : p.name;
      const m = mat4Mul(translation(pl.position), eulerDeg(pl.rotation ?? [0, 0, 0]));
      glb.push({ name, mesh: pl.rotation || pl.position.some((v) => v !== 0) ? transformMesh(p.mesh, m) : p.mesh });
      named[name] = l as SplatPart;
    });
  }
  return { ...o, src: glbDataUri(toGlb(glb)), parts: named };
}

/** Give the parts with these roles box-projected UVs (`scale` uv units per metre) so a material's `map` can detail them. */
export const withUv = (parts: Part[], roles: string[], scale = 1): Part[] => parts.map((p) => (roles.includes(p.role) ? { ...p, mesh: boxUv(p.mesh, scale) } : p));

/** The total triangle count of parts (each placed copy counts). */
export const partTriangles = (parts: Part[]): number => parts.reduce((n, p) => n + (p.mesh.indices.length / 3) * (p.at?.length ?? 1), 0);

export type { Material };

// Builds a seeded game project: flat lists of objects and materials, and the
// seed file Studio and the desktop app both read.

import type { Vec3 } from "@motion-sdk/game";

import { lineCount } from "../src/engine/script.ts";
import type { Geometry, Material, SceneDocument, SceneObject } from "../src/engine/types.ts";
import { triangles } from "../src/viewport3d/geometry.ts";

const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
export const vec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

export interface Extra {
  parent?: string;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  instances?: SceneObject["instances"];
  cast?: boolean;
  components?: SceneObject["components"];
}

export const box = (size: Vec3, bevel?: number): Geometry => ({ type: "box", size: vec(size), ...(bevel && { bevel }) });
export const at = (position: Vec3, rotation?: Vec3, scale?: Vec3) => ({
  position: vec(position),
  ...(rotation && { rotation: vec(rotation) }),
  ...(scale && { scale: vec(scale) }),
});
export const glow = (color: string, intensity: number): Partial<Material> => ({ emissive: color, emissive_intensity: intensity });

export interface SeedMeta {
  id: string;
  name: string;
  scripts: Record<string, string>;
  order: readonly string[];
  activeCamera: string;
  thread?: string;
  post?: SceneDocument["post"];
  environment: SceneDocument["environment"];
}

export function seedBuilder() {
  const objects: SceneObject[] = [];
  const materials: Material[] = [];

  function material(id: string, name: string, color: string, extra: Partial<Material> = {}): string {
    materials.push({ id, name, kind: "standard", base_color: color, metallic: 0, roughness: 0.8, anisotropy: 0, ...extra });
    return id;
  }

  function add(id: string, name: string, kind: SceneObject["kind"], extra: Extra = {}, more: Partial<SceneObject> = {}): SceneObject {
    if (objects.some((o) => o.id === id)) throw new Error(`"${id}" is added twice`);
    const object: SceneObject = {
      id,
      name,
      kind,
      parent: extra.parent ?? "scene_root",
      visible: true,
      locked: false,
      transform: { position: vec(extra.position ?? [0, 0, 0]), rotation: vec(extra.rotation ?? [0, 0, 0]), scale: vec(extra.scale ?? [1, 1, 1]) },
      ...(extra.instances && { instances: extra.instances }),
      ...(extra.cast === false && { cast_shadows: false }),
      ...(extra.components && { components: extra.components }),
      ...more,
    };
    objects.push(object);
    return object;
  }

  add("scene_root", "Scene Root", "root").parent = null;

  const mesh = (id: string, name: string, geometry: Geometry, mat: string, extra: Extra = {}) =>
    add(id, name, "mesh", extra, { material: mat, geometry });
  const group = (id: string, name: string, extra: Extra = {}) => add(id, name, "group", extra);
  const light = (id: string, name: string, position: Vec3, props: SceneObject["light"]) => add(id, name, "light", { position }, { light: props });
  const camera = (id: string, name: string, position: Vec3, target: Vec3, focalMm: number) =>
    add(id, name, "camera", { position }, { camera: { focal_mm: round(focalMm), aperture: 8, iso: 200, target: vec(target) } });

  /** The seed file: the document without script sources, which sit beside it. */
  function file(meta: SeedMeta) {
    const used = new Set(objects.map((o) => o.material));
    const document: SceneDocument = {
      id: meta.id,
      name: meta.name,
      template: "game",
      render_asset: null,
      verify_asset: null,
      thumb_position: "50% 50%",
      updated: "now",
      loc: 0,
      tris: Math.round(objects.reduce((total, o) => total + (o.geometry ? triangles(o.geometry) * (o.instances?.length ?? 1) : 0), 0)),
      default_selection: null,
      main_script: meta.order[0]!,
      graph_file: "scene.dag",
      scripts: meta.order.map((name) => ({ name, source: meta.scripts[name]! })),
      objects,
      materials: materials.filter((m) => used.has(m.id)),
      post: meta.post ?? { ao: 0, ao_enabled: false, exposure_ev: 0.3, tonemap: "neutral" },
      render: { path_tracer: false, shading: "path_trace", spp: 32, max_spp: 128, bounces: 4 },
      timeline: { fps: 30, frames: 30, markers: [], tracks: [] },
      bindings: [],
      graph: { nodes: [], edges: [] },
      environment: meta.environment,
      active_camera: meta.activeCamera,
    };
    document.loc = lineCount(document);
    return {
      branch: "main",
      script_files: [...meta.order],
      main_branch_script: null,
      document: { ...document, scripts: [] },
      threads: [{ id: "play", title: meta.thread ?? "Play-testing" }],
      turns: [],
    };
  }

  return { objects, materials, material, add, mesh, group, light, camera, file };
}

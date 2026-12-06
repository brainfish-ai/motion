/**
 * Mesh mode: turn a generated, textured GLB (from an image-to-3D model such
 * as Microsoft TRELLIS) into a scene model node.
 *
 * The primitive loop (blockout, form, materials) tops out on organic
 * subjects: characters, plush, food. Mesh mode skips it. An image-to-3D
 * endpoint turns the reference into a textured GLB
 * (`imageToMesh()` in `@motion-sdk/plugin-img2scene/node`), and these
 * helpers import it as a `model` geometry with its base colour texture
 * mapped through scene `textures` (Motion doesn't read glTF materials).
 *
 * ```ts
 * import { meshModel, meshScene, referenceCamera } from "@motion-sdk/plugin-img2scene";
 *
 * export const scene = meshScene({
 *   reference: { width: 1024, height: 1024 },
 *   camera: referenceCamera({ distance: 6, fov: 25, elevation: 8, target: [0, 1, 0] }),
 *   model: meshModel({ src: "fox.glb", texture: "fox.basecolor.png", fit: 2 }),
 * });
 * ```
 *
 * Generated meshes are static and unrigged. Animate the node's transform
 * (`turntable`, tracks), or rig the GLB elsewhere and play its clips.
 * Browser-safe: no Node APIs here.
 */
import { defineScene } from "@motion-sdk/scene";
import type { Camera, Color, Material, Node, Scene, Texture, Vec3 } from "@motion-sdk/scene";
import { backdrop, BACKDROP, type ReferenceSize } from "./index.ts";

export interface MeshModelOptions {
  /** The GLB: a path next to the scene, a URL in the browser, or a data URI. */
  src: string;
  /** Its base colour image, split out of the GLB (`extractBaseColor`). Omit for a flat `color`. */
  texture?: string;
  /** Largest side in world units (default 2). The model sits centred with its base at y = 0. */
  fit?: number;
  /** Node name (default `subject`), also used for the material and texture ids. */
  name?: string;
  /** Material overrides (default roughness 0.75, metalness 0: generated albedo is matte). */
  material?: Partial<Material>;
  /** Flat colour when there is no texture (default `#b0b0b0`). */
  color?: Color;
  position?: Vec3;
  /** Degrees. Generated meshes face +z like glTF; turn them with y. */
  rotation?: Vec3;
  /** Texture size cap in pixels (default the file's own). */
  size?: number;
}

/** One model node plus the material and texture it needs, ready to spread into a scene. */
export interface MeshModel {
  name: string;
  nodes: Record<string, Node>;
  materials: Record<string, Material>;
  textures: Record<string, Texture>;
}

/** A generated GLB as a scene model node with its base colour mapped. */
export function meshModel(o: MeshModelOptions): MeshModel {
  const name = o.name ?? "subject";
  const textures: Record<string, Texture> = {};
  const material: Material = { roughness: 0.75, metalness: 0, ...o.material };
  if (o.texture) {
    textures[`${name}_base`] = { src: o.texture, ...(o.size ? { size: o.size } : {}) };
    material.map = { texture: `${name}_base` };
  } else {
    material.color ??= o.color ?? "#b0b0b0";
  }
  const transform = o.position || o.rotation ? { transform: { ...(o.position ? { position: o.position } : {}), ...(o.rotation ? { rotation: o.rotation } : {}) } } : {};
  return {
    name,
    nodes: {
      [name]: {
        ...transform,
        mesh: { geometry: { model: { src: o.src, fit: o.fit ?? 2 } }, material: name, cast_shadows: true, receive_shadows: true },
      },
    },
    materials: { [name]: material },
    textures,
  };
}

export interface MeshSceneOptions {
  reference: ReferenceSize;
  camera: Camera;
  model: MeshModel;
  /** Extra nodes (a floor, props). */
  nodes?: Scene["nodes"];
  materials?: Scene["materials"];
  lighting?: Scene["lighting"];
  backdrop?: Color;
  timeline?: Scene["timeline"];
  exports?: Scene["exports"];
  post?: Scene["post"];
}

/** Like `propScene`, for a generated model: same canvas, flat backdrop and studio light, so `compare` works on it too. */
export function meshScene(o: MeshSceneOptions): Scene {
  const textures = o.model.textures;
  return defineScene({
    canvas: { width: o.reference.width, height: o.reference.height, fps: 30 },
    camera: o.camera,
    lighting: o.lighting ?? { rig: "studio_soft" },
    environment: backdrop(o.backdrop ?? BACKDROP),
    post: { vignette: 0, bloom: 0, ...o.post },
    ...(Object.keys(textures).length ? { textures } : {}),
    materials: { ...o.materials, ...o.model.materials },
    nodes: { ...o.nodes, ...o.model.nodes },
    timeline: o.timeline ?? { duration: 1 },
    ...(o.exports ? { exports: o.exports } : {}),
  });
}

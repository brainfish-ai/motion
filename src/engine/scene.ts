// Commands that build and animate a scene. Mirrors crates/studio-cmd/src/scene.rs.

import { checkTransform, CommandError, editable, range, unit, type Applied } from "./apply";
import * as fmt from "./format";
import type {
  Geometry,
  GeometryInput,
  Keyframe,
  Material,
  MaterialFields,
  ObjectKind,
  SceneCommand,
  SceneDocument,
  SceneObject,
  TextureSet,
  TextureSlot,
  Track,
  Vec3,
} from "./types";

const MAX_OBJECTS = 500;
const MAX_MATERIALS = 200;
const MAX_TRACKS = 200;
const MAX_KEYS = 500;
export const MAX_FRAMES = 3600;
const MAX_LATHE_POINTS = 128;
const MAX_EXTENT = 100;
const ROOT_ID = "scene_root";
export const TEXTURE_SLOTS: TextureSlot[] = ["albedo", "normal", "roughness", "metallic", "decal"];

const invalid = (message: string) => new CommandError(message);
const unknownObject = (id: string) => invalid(`unknown object \`${id}\``);
const unknownMaterial = (id: string) => invalid(`unknown material \`${id}\``);

function validId(id: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw invalid(`\`${id}\` is not a valid id: use letters, digits, \`_\` and \`-\``);
  }
}

function validLabel(label: string) {
  // eslint-disable-next-line no-control-regex
  if (!label.trim() || [...label].length > 64 || /[\u0000-\u001f\u007f-\u009f"\\]/.test(label)) {
    throw invalid("a name is 1 to 64 characters without quotes or backslashes");
  }
}

function color(name: string, value: string): string {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) throw invalid(`${name} expects #rrggbb`);
  return value.toLowerCase();
}

/** An image inside the project's `assets/` folder, and nowhere else. */
export function assetPath(path: string) {
  const ok =
    path.length <= 200 &&
    path.startsWith("assets/") &&
    path
      .slice("assets/".length)
      .split("/")
      .every((s) => s !== "" && s !== "." && s !== ".." && /^[A-Za-z0-9._ -]+$/.test(s)) &&
    /\.(png|jpe?g|webp)$/i.test(path);
  if (!ok) throw invalid(`\`${path}\` is not an image under the project's assets/ folder`);
}

function point(name: string, v: Vec3) {
  for (const c of v) range(name, c, -MAX_EXTENT, MAX_EXTENT);
}

/** Fills the defaults the Rust core fills when it reads a geometry. */
export function normalizeGeometry(input: GeometryInput): Geometry {
  const g = input as Record<string, unknown>;
  const n = (key: string, fallback: number) => (g[key] === undefined ? fallback : (g[key] as number));
  switch (input.type) {
    case "box": {
      const shape: Geometry = { type: "box", size: (g.size as Vec3 | undefined) ?? [1, 1, 1] };
      for (const key of ["bevel", "irregularity", "seed"] as const) if (g[key] != null) shape[key] = g[key] as number;
      return shape;
    }
    case "sphere":
      return { type: "sphere", radius: n("radius", 0.5) };
    case "cylinder":
    case "cone":
      return { type: input.type, radius: n("radius", 0.5), height: n("height", 1) };
    case "torus":
      return { type: "torus", radius: n("radius", 0.5), tube: n("tube", 0.25) };
    case "plane":
      return { type: "plane", size: (g.size as [number, number] | undefined) ?? [1, 1] };
    case "capsule":
      return { type: "capsule", radius: n("radius", 0.25), length: n("length", 1) };
    case "lathe":
      return { type: "lathe", points: (g.points as [number, number][]) ?? [], segments: n("segments", 64) };
    case "cyclorama":
      return {
        type: "cyclorama",
        width: n("width", 12),
        depth: n("depth", 9),
        height: n("height", 6),
        radius: n("radius", 1.6),
      };
    default:
      throw invalid(`unknown geometry \`${String(g.type)}\``);
  }
}

function checkGeometry(g: Geometry) {
  const size = (name: string, v: number) => range(name, v, 0.001, MAX_EXTENT);
  switch (g.type) {
    case "box":
      g.size.forEach((v) => size("box size", v));
      if (g.bevel !== undefined) range("bevel", g.bevel, 0, MAX_EXTENT);
      if (g.irregularity !== undefined) range("irregularity", g.irregularity, 0, 1);
      return;
    case "sphere":
      size("radius", g.radius);
      return;
    case "cylinder":
    case "cone":
      size("radius", g.radius);
      size("height", g.height);
      return;
    case "torus":
      size("radius", g.radius);
      size("tube", g.tube);
      return;
    case "plane":
      g.size.forEach((v) => size("plane size", v));
      return;
    case "capsule":
      size("radius", g.radius);
      size("length", g.length);
      return;
    case "lathe":
      if (g.points.length < 2 || g.points.length > MAX_LATHE_POINTS) {
        throw invalid(`a lathe profile needs 2 to ${MAX_LATHE_POINTS} points`);
      }
      range("segments", g.segments, 3, 256);
      for (const [radius, height] of g.points) {
        range("lathe radius", radius, 0, MAX_EXTENT);
        range("lathe height", height, -MAX_EXTENT, MAX_EXTENT);
      }
      if (g.points.every((p) => p[0] === 0)) throw invalid("a lathe profile needs a radius above zero");
      return;
    case "cyclorama":
      size("width", g.width);
      size("depth", g.depth);
      size("height", g.height);
      size("radius", g.radius);
  }
}

const kindFor = (g: Geometry | undefined): ObjectKind => (g?.type === "cyclorama" ? "floor" : g ? "mesh" : "group");

const findObject = (doc: SceneDocument, id: string) => doc.objects.find((o) => o.id === id);
const findMaterial = (doc: SceneDocument, id: string) => doc.materials.find((m) => m.id === id);

function freeObject(doc: SceneDocument, id: string) {
  validId(id);
  if (findObject(doc, id)) throw invalid(`an object \`${id}\` already exists`);
  if (doc.objects.length >= MAX_OBJECTS) throw invalid(`a scene holds at most ${MAX_OBJECTS} objects`);
}

const defaultParent = (doc: SceneDocument) => (findObject(doc, ROOT_ID) ? ROOT_ID : null);

function blank(id: string, label: string | undefined, kind: ObjectKind): SceneObject {
  const name = label ?? id;
  validLabel(name);
  return {
    id,
    name,
    kind,
    parent: null,
    visible: true,
    locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  };
}

function checkObject(object: SceneObject) {
  validId(object.id);
  checkTransform(object.transform.position, object.transform.rotation, object.transform.scale);
  if (object.geometry) checkGeometry(object.geometry);
}

/** The object and everything parented to it, in outliner order. */
function subtree(doc: SceneDocument, id: string): string[] {
  const ids = new Set([id]);
  for (;;) {
    const next = doc.objects.filter((o) => !ids.has(o.id) && o.parent && ids.has(o.parent));
    if (!next.length) break;
    next.forEach((o) => ids.add(o.id));
  }
  return doc.objects.filter((o) => ids.has(o.id)).map((o) => o.id);
}

function remove(doc: SceneDocument, id: string, force: boolean): Applied {
  const target = findObject(doc, id);
  if (!target) throw unknownObject(id);
  if (target.kind === "root") throw invalid("the scene root cannot be deleted");
  const ids = subtree(doc, id);
  const locked = !force && ids.map((i) => findObject(doc, i)!).find((o) => o.locked);
  if (locked) throw invalid(`\`${locked.name}\` is locked`);
  const objects = ids.map((i) => {
    const index = doc.objects.findIndex((o) => o.id === i);
    return { index, object: structuredClone(doc.objects[index]) };
  });
  doc.objects = doc.objects.filter((o) => !ids.includes(o.id));
  const tracks = doc.timeline.tracks
    .map((track, index) => ({ index, track: structuredClone(track) }))
    .filter((t) => ids.includes(t.track.object));
  doc.timeline.tracks = doc.timeline.tracks.filter((t) => !ids.includes(t.object));
  const active = doc.active_camera ?? null;
  if (active !== null && ids.includes(active)) delete doc.active_camera;
  return { label: `Delete ${target.name}`, inverse: { type: "RestoreObjects", objects, tracks, active_camera: active } };
}

function checkLockedMaterial(doc: SceneDocument, id: string) {
  const holder = doc.objects.find((o) => o.locked && o.material === id);
  const material = findMaterial(doc, id);
  if (holder && material) {
    throw invalid(`\`${holder.name}\` is locked, so its material \`${material.name}\` cannot change`);
  }
}

function setFields(material: Material, fields: MaterialFields) {
  if (fields.base_color != null) material.base_color = color("base_color", fields.base_color);
  if (fields.metallic != null) material.metallic = unit("metallic", fields.metallic);
  if (fields.roughness != null) material.roughness = unit("roughness", fields.roughness);
  if (fields.clearcoat != null) material.clearcoat = unit("clearcoat", fields.clearcoat);
  if (fields.clearcoat_roughness != null) {
    material.clearcoat_roughness = unit("clearcoat_roughness", fields.clearcoat_roughness);
  }
  if (fields.transmission != null) material.transmission = unit("transmission", fields.transmission);
  if (fields.ior != null) material.ior = range("ior", fields.ior, 1, 3);
  if (fields.opacity != null) material.opacity = unit("opacity", fields.opacity);
  if (fields.normal_scale != null) material.normal_scale = range("normal_scale", fields.normal_scale, 0, 10);
  if (fields.emissive != null) material.emissive = color("emissive", fields.emissive);
  if (fields.emissive_intensity != null) {
    material.emissive_intensity = range("emissive_intensity", fields.emissive_intensity, 0, 100);
  }
  if (fields.textures != null) {
    const set: TextureSet = { ...material.textures };
    // The Rust core reads the slots in sorted order, so errors agree.
    for (const slot of Object.keys(fields.textures).sort() as TextureSlot[]) {
      const path = fields.textures[slot];
      if (!TEXTURE_SLOTS.includes(slot)) {
        throw invalid(`unknown texture slot \`${slot}\`; use ${TEXTURE_SLOTS.join(", ")}`);
      }
      if (!path) delete set[slot];
      else {
        assetPath(path);
        set[slot] = path;
      }
    }
    if (Object.keys(set).length) material.textures = set;
    else delete material.textures;
  }
  if (fields.decal_rect != null) {
    const [u0, v0, u1, v1] = fields.decal_rect;
    fields.decal_rect.forEach((v) => unit("decal_rect", v));
    if (u1 <= u0 || v1 <= v0) throw invalid("decal_rect is [u0, v0, u1, v1] with u1 > u0 and v1 > v0");
    material.decal_rect = [u0, v0, u1, v1];
  }
}

function newMaterial(id: string, label: string | undefined): Material {
  const name = label ?? id;
  validLabel(name);
  return { id, name, kind: "physical", base_color: "#b4b6ba", metallic: 0, roughness: 0.5, anisotropy: 0 };
}

interface Aim {
  position?: Vec3;
  target?: Vec3;
  focal_mm?: number;
  aperture?: number;
}

function applyAim(camera: SceneObject, aim: Aim) {
  const props = camera.camera;
  if (!props) throw invalid(`\`${camera.id}\` is not a camera`);
  if (aim.position) {
    point("camera position", aim.position);
    camera.transform = { ...camera.transform, position: aim.position };
  }
  if (aim.target) {
    point("camera target", aim.target);
    props.target = aim.target;
  }
  if (aim.focal_mm != null) props.focal_mm = range("focal_mm", aim.focal_mm, 10, 200);
  if (aim.aperture != null) props.aperture = range("aperture", aim.aperture, 1, 32);
}

/** The range a keyed value may take, or `null` when the object has no such property. */
export function propertyRange(object: SceneObject, property: string): [number, number] | null {
  const position: [number, number] = [-MAX_EXTENT, MAX_EXTENT];
  const rotation: [number, number] = [-1e6, 1e6];
  switch (property) {
    case "pos.x":
    case "pos.y":
    case "pos.z":
      return position;
    case "rot.x":
    case "rot.y":
    case "rot.z":
    case "rotation.z":
      return rotation;
    case "scale":
    case "scale.x":
    case "scale.y":
    case "scale.z":
      return [0.01, 20];
    case "cam.pos.x":
    case "cam.pos.y":
    case "cam.pos.z":
    case "cam.target.x":
    case "cam.target.y":
    case "cam.target.z":
      return object.camera ? position : null;
    case "cam.focal_mm":
      return object.camera ? [10, 200] : null;
    case "cam.aperture":
      return object.camera ? [1, 32] : null;
    case "dolly":
      return object.camera ? [-1, 4] : null;
    case "light.intensity":
    case "intensity":
      return object.light ? [0, 10] : null;
    case "light.kelvin":
      return object.light ? [1000, 12000] : null;
    case "material.roughness":
    case "material.metallic":
    case "material.opacity":
    case "material.clearcoat":
    case "material.transmission":
      return object.material ? [0, 1] : null;
    case "material.emissive_intensity":
      return object.material ? [0, 100] : null;
    default:
      return null;
  }
}

function setKeyframe(doc: SceneDocument, command: Extract<SceneCommand, { type: "SetKeyframe" }>): Applied {
  const { object_id: objectId, property, track_id: trackId } = command;
  const object = findObject(doc, objectId);
  if (!object) throw unknownObject(objectId);
  const limits = propertyRange(object, property);
  if (!limits) throw invalid(`\`${object.name}\` has no property \`${property}\``);
  range(property, command.value, limits[0], limits[1]);
  range("frame", command.frame, 0, MAX_FRAMES);
  const tracks = doc.timeline.tracks;
  const index = tracks.findIndex((t) =>
    trackId !== undefined ? t.id === trackId : t.object === objectId && t.property === property,
  );
  const found = index >= 0 ? tracks[index] : undefined;
  const id = found?.id ?? trackId ?? `${objectId}:${property}`;
  if (found && (found.object !== objectId || found.property !== property)) {
    throw invalid(`track \`${id}\` animates something else`);
  }
  if (!found) {
    // eslint-disable-next-line no-control-regex
    if (!id || id.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(id)) {
      throw invalid("a track id is 1 to 128 characters");
    }
    if (tracks.length >= MAX_TRACKS) throw invalid(`a timeline holds at most ${MAX_TRACKS} tracks`);
  }
  const previous = found ? structuredClone(found) : null;
  const at = found ? index : tracks.length;
  if (!found) tracks.push({ id, object: objectId, property, label: `${object.name}.${property}`, keys: [] });
  const keys = tracks[at].keys;
  const key: Keyframe = { frame: command.frame, value: command.value };
  if (command.easing) key.easing = command.easing;
  const existing = keys.findIndex((k) => Math.abs(k.frame - key.frame) < 1e-3);
  if (existing >= 0) {
    const easing = key.easing ?? keys[existing].easing;
    keys[existing] = easing ? { ...key, easing } : key;
  } else {
    if (keys.length >= MAX_KEYS) throw invalid(`a track holds at most ${MAX_KEYS} keys`);
    const insert = keys.findIndex((k) => k.frame > key.frame);
    keys.splice(insert < 0 ? keys.length : insert, 0, key);
  }
  return {
    label: `Key ${object.name} ${property} at frame ${fmt.num(command.frame)}`,
    inverse: { type: "RestoreTrack", track_id: id, index: at, previous },
  };
}

function deleteKeyframe(doc: SceneDocument, trackId: string, frame: number): Applied {
  const tracks = doc.timeline.tracks;
  const index = tracks.findIndex((t) => t.id === trackId);
  if (index < 0) throw invalid(`unknown track \`${trackId}\``);
  const previous: Track = structuredClone(tracks[index]);
  const key = tracks[index].keys.findIndex((k) => Math.abs(k.frame - frame) < 1e-3);
  if (key < 0) throw invalid(`track \`${trackId}\` has no key at frame ${fmt.num(frame)}`);
  tracks[index].keys.splice(key, 1);
  if (!tracks[index].keys.length) tracks.splice(index, 1);
  return {
    label: `Delete ${previous.label} key at frame ${fmt.num(frame)}`,
    inverse: { type: "RestoreTrack", track_id: trackId, index, previous },
  };
}

export function applyScene(doc: SceneDocument, command: SceneCommand): Applied {
  switch (command.type) {
    case "AddObject": {
      freeObject(doc, command.id);
      const shape = command.geometry ? normalizeGeometry(command.geometry) : undefined;
      if (shape) checkGeometry(shape);
      const object = blank(command.id, command.label, kindFor(shape));
      if (command.parent != null) {
        if (!findObject(doc, command.parent)) throw unknownObject(command.parent);
        object.parent = command.parent;
      } else object.parent = defaultParent(doc);
      if (command.transform) {
        const { position, rotation, scale } = command.transform;
        checkTransform(position, rotation, scale);
        object.transform = {
          position: position ?? object.transform.position,
          rotation: rotation ?? object.transform.rotation,
          scale: scale ?? object.transform.scale,
        };
      }
      if (command.material_id != null) {
        if (!findMaterial(doc, command.material_id)) throw unknownMaterial(command.material_id);
        object.material = command.material_id;
      }
      if (shape) object.geometry = shape;
      object.visible = command.visible ?? true;
      object.locked = command.locked ?? false;
      doc.objects.push(object);
      return { label: `Add ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "DeleteObject":
      return remove(doc, command.id, false);
    case "UndoAdd":
      if (!findObject(doc, command.id)) return { label: `Remove ${command.id}`, inverse: command };
      return remove(doc, command.id, true);
    case "RestoreObjects": {
      const names: string[] = [];
      for (const { index, object } of command.objects) {
        checkObject(object);
        freeObject(doc, object.id);
        doc.objects.splice(Math.min(index, doc.objects.length), 0, structuredClone(object));
        names.push(object.name);
      }
      for (const { index, track } of command.tracks) {
        doc.timeline.tracks.splice(Math.min(index, doc.timeline.tracks.length), 0, structuredClone(track));
      }
      if (command.active_camera === null) delete doc.active_camera;
      else doc.active_camera = command.active_camera;
      const root = command.objects.find((o) => !command.objects.some((p) => p.object.id === o.object.parent));
      if (!root) throw invalid("nothing to restore");
      return { label: `Restore ${names.join(", ")}`, inverse: { type: "UndoAdd", id: root.object.id } };
    }
    case "SetGeometry": {
      const shape = command.geometry ? normalizeGeometry(command.geometry) : null;
      if (shape) checkGeometry(shape);
      const target = editable(doc, command.id);
      if (target.light || target.camera || target.kind === "root") {
        throw invalid(`\`${target.name}\` cannot have geometry`);
      }
      const previous = target.geometry ?? null;
      if (shape) {
        target.geometry = shape;
        target.kind = kindFor(shape);
      } else delete target.geometry;
      return { label: `Set ${target.name} geometry`, inverse: { type: "SetGeometry", id: command.id, geometry: previous } };
    }
    case "AddMaterial": {
      validId(command.id);
      if (findMaterial(doc, command.id)) throw invalid(`a material \`${command.id}\` already exists`);
      if (doc.materials.length >= MAX_MATERIALS) throw invalid(`a scene holds at most ${MAX_MATERIALS} materials`);
      const material = newMaterial(command.id, command.label);
      setFields(material, command);
      doc.materials.push(material);
      return { label: `Add material ${material.name}`, inverse: { type: "UndoAddMaterial", id: command.id } };
    }
    case "UpdateMaterial": {
      checkLockedMaterial(doc, command.id);
      const index = doc.materials.findIndex((m) => m.id === command.id);
      if (index < 0) throw unknownMaterial(command.id);
      const material = doc.materials[index];
      const previous = structuredClone(material);
      if (command.label !== undefined) {
        validLabel(command.label);
        material.name = command.label;
      }
      setFields(material, command);
      return {
        label: `Update material ${material.name}`,
        inverse: { type: "RestoreMaterial", material: previous, index },
      };
    }
    case "DeleteMaterial":
    case "UndoAddMaterial": {
      const index = doc.materials.findIndex((m) => m.id === command.id);
      if (command.type === "UndoAddMaterial" && index < 0) {
        return { label: `Remove material ${command.id}`, inverse: command };
      }
      const user = doc.objects.find((o) => o.material === command.id);
      if (user) throw invalid(`\`${user.name}\` still uses \`${command.id}\``);
      if (index < 0) throw unknownMaterial(command.id);
      const [material] = doc.materials.splice(index, 1);
      return { label: `Delete material ${material.name}`, inverse: { type: "RestoreMaterial", material, index } };
    }
    case "RestoreMaterial": {
      validId(command.material.id);
      const at = doc.materials.findIndex((m) => m.id === command.material.id);
      let inverse: SceneCommand;
      if (at >= 0) {
        inverse = { type: "RestoreMaterial", material: doc.materials[at], index: command.index };
        doc.materials[at] = structuredClone(command.material);
      } else {
        doc.materials.splice(Math.min(command.index, doc.materials.length), 0, structuredClone(command.material));
        inverse = { type: "UndoAddMaterial", id: command.material.id };
      }
      return { label: `Restore material ${command.material.name}`, inverse };
    }
    case "AssignMaterial": {
      let name: string | null = null;
      if (command.material_id != null) {
        const material = findMaterial(doc, command.material_id);
        if (!material) throw unknownMaterial(command.material_id);
        name = material.name;
      }
      const target = editable(doc, command.object_id);
      if (target.light || target.camera) throw invalid(`\`${target.name}\` takes no material`);
      const previous = target.material ?? null;
      if (command.material_id != null) target.material = command.material_id;
      else delete target.material;
      return {
        label: name === null ? `Clear the material of ${target.name}` : `Assign ${name} to ${target.name}`,
        inverse: { type: "AssignMaterial", object_id: command.object_id, material_id: previous },
      };
    }
    case "AddLight": {
      freeObject(doc, command.id);
      point("light position", command.position);
      if (command.target) point("light target", command.target);
      const object = blank(command.id, command.label, "light");
      object.parent = defaultParent(doc);
      object.transform.position = command.position;
      object.light = {
        intensity: range("intensity", command.intensity ?? 1, 0, 10),
        kelvin: range("kelvin", command.kelvin ?? 5500, 1000, 12000),
        kind: command.kind ?? "area",
        target: command.target ?? [0, 0, 0],
      };
      if (command.color != null) object.light.color = color("color", command.color);
      if (command.angle != null) object.light.angle = range("angle", command.angle, 1, 89);
      doc.objects.push(object);
      return { label: `Add light ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "RemoveLight": {
      const target = findObject(doc, command.id);
      if (!target) throw unknownObject(command.id);
      if (!target.light) throw invalid(`\`${command.id}\` is not a light`);
      return remove(doc, command.id, false);
    }
    case "AddCamera": {
      freeObject(doc, command.id);
      const object = blank(command.id, command.label, "camera");
      object.parent = defaultParent(doc);
      object.camera = { focal_mm: 50, aperture: 4, iso: 100, target: [0, 0, 0] };
      applyAim(object, command);
      doc.objects.push(object);
      return { label: `Add camera ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "SetActiveCamera": {
      const previousActive = doc.active_camera ?? null;
      const camera = editable(doc, command.id);
      const previous = structuredClone(camera);
      if (!camera.camera) throw invalid(`\`${command.id}\` is not a camera`);
      if (command.label !== undefined) {
        validLabel(command.label);
        camera.name = command.label;
      }
      applyAim(camera, command);
      doc.active_camera = command.id;
      return {
        label: `Look through ${camera.name}`,
        inverse: { type: "RestoreObject", object: previous, active_camera: previousActive },
      };
    }
    case "RestoreObject": {
      checkObject(command.object);
      const previousActive = doc.active_camera ?? null;
      if (command.active_camera === null) delete doc.active_camera;
      else doc.active_camera = command.active_camera;
      const at = doc.objects.findIndex((o) => o.id === command.object.id);
      if (at < 0) throw unknownObject(command.object.id);
      const previous = doc.objects[at];
      doc.objects[at] = structuredClone(command.object);
      return {
        label: `Restore ${command.object.name}`,
        inverse: { type: "RestoreObject", object: previous, active_camera: previousActive },
      };
    }
    case "SetLight": {
      if (command.target) point("light target", command.target);
      const active = doc.active_camera ?? null;
      const object = editable(doc, command.id);
      const previous = structuredClone(object);
      const props = object.light;
      if (!props) throw invalid(`\`${command.id}\` is not a light`);
      if (command.kind) props.kind = command.kind;
      if (command.target) props.target = command.target;
      if (command.color != null) {
        if (command.color === "") delete props.color;
        else props.color = color("color", command.color);
      }
      if (command.angle != null) props.angle = range("angle", command.angle, 1, 89);
      return { label: `Set ${object.name}`, inverse: { type: "RestoreObject", object: previous, active_camera: active } };
    }
    case "SetEnvironment": {
      const previous = doc.environment ? structuredClone(doc.environment) : null;
      const next = previous ? structuredClone(previous) : { intensity: 1, rotation: 0 };
      const env: NonNullable<SceneDocument["environment"]> = next;
      if (command.sky_asset != null) {
        if (command.sky_asset === "") delete env.sky_asset;
        else {
          assetPath(command.sky_asset);
          env.sky_asset = command.sky_asset;
        }
      }
      if (command.intensity != null) env.intensity = range("environment intensity", command.intensity, 0, 8);
      if (command.rotation != null) env.rotation = range("environment rotation", command.rotation, -3600, 3600);
      if (command.cyclorama_color != null) env.cyclorama_color = color("cyclorama_color", command.cyclorama_color);
      doc.environment = env;
      return { label: "Set environment", inverse: { type: "RestoreEnvironment", environment: previous } };
    }
    case "RestoreEnvironment": {
      const previous = doc.environment ?? null;
      if (command.environment) doc.environment = structuredClone(command.environment);
      else delete doc.environment;
      return { label: "Restore environment", inverse: { type: "RestoreEnvironment", environment: previous } };
    }
    case "SetTimeline": {
      const t = doc.timeline;
      const inverse: SceneCommand = {
        type: "RestoreTimeline",
        fps: t.fps,
        frames: t.frames,
        loop: t.loop ?? null,
        markers: t.markers,
      };
      if (command.fps != null) t.fps = range("fps", command.fps, 1, 120);
      if (command.frames != null) t.frames = range("frames", command.frames, 1, MAX_FRAMES);
      if (command.loop != null) t.loop = command.loop;
      if (command.markers != null) {
        if (command.markers.length > 64) throw invalid("at most 64 markers");
        command.markers.forEach((m) => range("marker", m, 0, MAX_FRAMES));
        t.markers = [...command.markers];
      }
      return { label: `Set timeline to ${t.frames} frames at ${t.fps} fps`, inverse };
    }
    case "RestoreTimeline": {
      const t = doc.timeline;
      const inverse: SceneCommand = {
        type: "RestoreTimeline",
        fps: t.fps,
        frames: t.frames,
        loop: t.loop ?? null,
        markers: t.markers,
      };
      t.fps = command.fps;
      t.frames = command.frames;
      if (command.loop === null) delete t.loop;
      else t.loop = command.loop;
      t.markers = [...command.markers];
      return { label: "Restore timeline", inverse };
    }
    case "SetKeyframe":
      return setKeyframe(doc, command);
    case "DeleteKeyframe":
      return deleteKeyframe(doc, command.track_id, command.frame);
    case "RestoreTrack": {
      const tracks = doc.timeline.tracks;
      const current = tracks.findIndex((t) => t.id === command.track_id);
      const replaced = current >= 0 ? tracks.splice(current, 1)[0] : null;
      const at = current >= 0 ? current : command.index;
      if (command.previous) tracks.splice(Math.min(at, tracks.length), 0, structuredClone(command.previous));
      return {
        label: "Restore keyframes",
        inverse: { type: "RestoreTrack", track_id: command.track_id, index: at, previous: replaced },
      };
    }
  }
}

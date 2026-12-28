// Frame-accurate evaluation of the scene timeline. Fractional frames are allowed.

import type { Easing, Keyframe, Material, SceneDocument, SceneObject, Vec3 } from "../engine/types";

export function ease(easing: Easing, t: number): number {
  switch (easing) {
    case "linear":
      return t;
    case "ease_in":
      return t * t;
    case "ease_out":
      return 1 - (1 - t) * (1 - t);
    case "hold":
      return 0;
    case "ease_in_out":
      return t * t * (3 - 2 * t);
  }
}

/** The value of a sorted key list at `frame`, or `null` without keys. */
export function sampleKeys(keys: Keyframe[], frame: number): number | null {
  if (!keys.length) return null;
  if (frame <= keys[0].frame) return keys[0].value;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (frame < b.frame) {
      const t = (frame - a.frame) / (b.frame - a.frame);
      return a.value + (b.value - a.value) * ease(a.easing ?? "ease_in_out", t);
    }
  }
  return keys[keys.length - 1].value;
}

const AXIS = { x: 0, y: 1, z: 2 } as const;
type Axis = keyof typeof AXIS;

const withAxis = (v: Vec3, axis: Axis, value: number): Vec3 => {
  const next: Vec3 = [...v];
  next[AXIS[axis]] = value;
  return next;
};

function animate(object: SceneObject, material: Material | undefined, property: string, value: number) {
  const axis = property.slice(-1) as Axis;
  const t = object.transform;
  if (property.startsWith("pos.") || property.startsWith("cam.pos.")) {
    object.transform = { ...t, position: withAxis(t.position, axis, value) };
  } else if (property.startsWith("rot.") || property === "rotation.z") {
    object.transform = { ...t, rotation: withAxis(t.rotation, axis, value) };
  } else if (property === "scale") {
    object.transform = { ...t, scale: [value, value, value] };
  } else if (property.startsWith("scale.")) {
    object.transform = { ...t, scale: withAxis(t.scale, axis, value) };
  } else if (property === "opacity") {
    object.opacity = value;
  } else if (object.camera && property.startsWith("cam.target.")) {
    object.camera = { ...object.camera, target: withAxis(object.camera.target ?? [0, 0, 0], axis, value) };
  } else if (object.camera && (property === "cam.focal_mm" || property === "cam.aperture" || property === "cam.ortho_height")) {
    const key =
      property === "cam.focal_mm" ? "focal_mm" : property === "cam.aperture" ? "aperture" : "ortho_height";
    object.camera = { ...object.camera, [key]: value };
  } else if (object.camera && property === "dolly") {
    // A fraction of the way from the camera to what it looks at.
    const target = object.camera.target ?? [0, 0, 0];
    object.transform = {
      ...t,
      position: t.position.map((p, i) => p + (target[i] - p) * value) as Vec3,
    };
  } else if (object.light && (property === "light.intensity" || property === "intensity")) {
    object.light = { ...object.light, intensity: value };
  } else if (object.light && property === "light.kelvin") {
    object.light = { ...object.light, kelvin: value };
  } else if (material && property.startsWith("material.")) {
    Object.assign(material, { [property.slice("material.".length)]: value });
  }
}

/** The sky and haze the latest cue at or before `frame` sets. */
function weather(doc: SceneDocument, frame: number): SceneDocument {
  const environment = doc.environment;
  if (!environment?.cues?.length) return doc;
  const cue = environment.cues.filter((c) => c.frame <= frame).sort((a, b) => b.frame - a.frame)[0];
  if (!cue) return doc;
  const { sky = environment.sky, haze = environment.haze, puffs = environment.puffs, underwater = environment.underwater } = cue;
  return { ...doc, environment: { ...environment, sky, haze, ...(puffs ? { puffs } : {}), ...(underwater ? { underwater } : {}) } };
}

/** The document as it stands at `frame`. Parts without tracks are shared with `doc`. */
export function evaluate(source: SceneDocument, frame: number): SceneDocument {
  const doc = weather(source, frame);
  if (!doc.timeline.tracks.length) return doc;
  const objects = [...doc.objects];
  const materials = [...doc.materials];
  const clonedObjects = new Map<string, SceneObject>();
  const clonedMaterials = new Map<string, Material>();
  for (const track of doc.timeline.tracks) {
    // SVG part targets (`node#part`) and engine-evaluated 2D tracks are driven inside the WASM engine.
    if (
      track.object.includes("#") ||
      track.property === "trim_start" ||
      track.property === "trim_end" ||
      track.property === "morph" ||
      track.property === "bend"
    ) {
      continue;
    }
    const value = sampleKeys(track.keys, frame);
    if (value === null) continue;
    let object = clonedObjects.get(track.object);
    if (!object) {
      const index = objects.findIndex((o) => o.id === track.object);
      if (index < 0) continue;
      object = { ...objects[index] };
      objects[index] = object;
      clonedObjects.set(object.id, object);
    }
    let material: Material | undefined;
    if (track.property.startsWith("material.") && object.material) {
      material = clonedMaterials.get(object.material);
      if (!material) {
        const index = materials.findIndex((m) => m.id === object.material);
        if (index >= 0) {
          material = { ...materials[index] };
          materials[index] = material;
          clonedMaterials.set(material.id, material);
        }
      }
    }
    animate(object, material, track.property, value);
  }
  return { ...doc, objects, materials };
}

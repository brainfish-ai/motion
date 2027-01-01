// Semantic scene diff. Mirrors crates/studio-cmd/src/diff.rs.

import * as fmt from "./format";
import { TEXTURE_SLOTS } from "./scene";
import type { DiffLine, Haze, Material, Modifier, SceneDocument, SceneObject, SkyColors, TextureSet, Track, Vec3 } from "./types";

export interface SceneDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
}

type Change = [key: string, before: string | null, after: string | null];

function push(changes: Change[], key: string, before: string | null, after: string | null) {
  if (before !== after) changes.push([key, before, after]);
}

const maybe = (v: number | null | undefined) => (v === null || v === undefined ? null : fmt.num(v));

function modifierKey(modifier: string, param: string): string {
  const known: Record<string, string> = {
    "radial_knurl.pitch_mm": "knurlPitch",
    "radial_knurl.teeth": "teeth",
    "radial_knurl.depth_mm": "depth",
    "bevel.width_mm": "chamfer",
    "bevel.segments": "rings",
  };
  return known[`${modifier}.${param}`] ?? `${modifier}.${param}`;
}

function modifierChanges(changes: Change[], before: Modifier[], after: Modifier[]) {
  const ids = after.map((m) => m.id);
  for (const m of before) if (!ids.includes(m.id)) ids.push(m.id);
  for (const id of ids) {
    const old = before.find((m) => m.id === id);
    const next = after.find((m) => m.id === id);
    for (const param of Object.keys((next ?? old)!.params).sort()) {
      push(changes, modifierKey(id, param), maybe(old?.params[param]), maybe(next?.params[param]));
    }
    if (old && next) push(changes, `${id}.enabled`, String(old.enabled), String(next.enabled));
  }
}

function textures(set: TextureSet | undefined): string | null {
  if (!set) return null;
  const parts = TEXTURE_SLOTS.flatMap((slot) => (set[slot] ? [`${slot}=${set[slot]}`] : []));
  return parts.length ? parts.join(" ") : null;
}

function materialExtras(changes: Change[], prefix: string, old: Material, next: Material) {
  const pairs: [string, number | undefined, number | undefined][] = [
    ["clearcoat", old.clearcoat, next.clearcoat],
    ["clearcoatRoughness", old.clearcoat_roughness, next.clearcoat_roughness],
    ["transmission", old.transmission, next.transmission],
    ["ior", old.ior, next.ior],
    ["opacity", old.opacity, next.opacity],
    ["normalScale", old.normal_scale, next.normal_scale],
    ["emissiveIntensity", old.emissive_intensity, next.emissive_intensity],
  ];
  for (const [name, a, b] of pairs) push(changes, `${prefix}.${name}`, maybe(a), maybe(b));
  push(changes, `${prefix}.emissive`, old.emissive ?? null, next.emissive ?? null);
  push(changes, `${prefix}.unlit`, old.unlit == null ? null : String(old.unlit), next.unlit == null ? null : String(next.unlit));
  push(changes, `${prefix}.textures`, textures(old.textures), textures(next.textures));
  const rect = (r: number[] | undefined) => (r ? r.map((v) => fmt.num(v)).join(" ") : null);
  push(changes, `${prefix}.decalRect`, rect(old.decal_rect), rect(next.decal_rect));
  push(changes, `${prefix}.preset`, old.preset?.replace("_", "") ?? null, next.preset?.replace("_", "") ?? null);
}

const objectKind = (o: SceneObject) =>
  o.geometry?.type ?? (o.light ? "light" : o.camera ? "camera" : o.svg ? "svg" : o.text ? "text" : "group");

function objectExtras(changes: Change[], key: string, old: SceneObject, next: SceneObject) {
  const a = old.geometry;
  const b = next.geometry;
  if (!sameGeometry(a, b)) {
    const same = a?.type === b?.type;
    push(changes, `${key}.geometry`, a ? (same ? "previous shape" : a.type) : null, b ? (same ? "new shape" : b.type) : null);
  }
  push(changes, `${key}.material`, old.material ?? null, next.material ?? null);
  const vec = (v: Vec3 | undefined) => (v ? fmt.vec3(v) : null);
  if (old.light && next.light) {
    push(changes, `${key}.color`, old.light.color ?? null, next.light.color ?? null);
    push(changes, `${key}.target`, vec(old.light.target), vec(next.light.target));
  }
  if (old.camera && next.camera) {
    push(changes, "camera.target", vec(old.camera.target), vec(next.camera.target));
    push(changes, "camera.projection", old.camera.projection ?? null, next.camera.projection ?? null);
    push(changes, "camera.orthoHeight", maybe(old.camera.ortho_height), maybe(next.camera.ortho_height));
  }
  if (JSON.stringify(old.svg ?? null) !== JSON.stringify(next.svg ?? null)) {
    push(changes, `${key}.svg`, old.svg ? old.svg.src.slice(0, 40) : null, next.svg ? next.svg.src.slice(0, 40) : null);
  }
  if (JSON.stringify(old.text ?? null) !== JSON.stringify(next.text ?? null)) {
    push(changes, `${key}.text`, old.text ? old.text.content : null, next.text ? next.text.content : null);
  }
  push(changes, `${key}.layer`, maybe(old.layer), maybe(next.layer));
  push(changes, `${key}.opacity`, maybe(old.opacity), maybe(next.opacity));
  push(changes, `${key}.color`, old.color ?? null, next.color ?? null);
  if (JSON.stringify(old.clip ?? null) !== JSON.stringify(next.clip ?? null)) {
    push(changes, `${key}.clip`, old.clip ? JSON.stringify(old.clip) : null, next.clip ? JSON.stringify(next.clip) : null);
  }
  if (JSON.stringify(old.with ?? null) !== JSON.stringify(next.with ?? null)) {
    push(changes, `${key}.with`, old.with ? JSON.stringify(old.with) : null, next.with ? JSON.stringify(next.with) : null);
  }
}

const sameGeometry = (a: SceneObject["geometry"], b: SceneObject["geometry"]) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const keys = (track: Track) => track.keys.map((k) => `${fmt.num(k.frame)}:${fmt.num(k.value)}`).join(" ");

const skyText = (s: SkyColors) => `${s.zenith} ${s.horizon} ${s.ground}`;
const hazeText = (h: Haze) => `${h.color} ${fmt.num(h.density)}`;

function structural(out: SceneDiff, before: SceneDocument, after: SceneDocument) {
  let changes: Change[] = [];
  for (const material of after.materials) {
    if (before.materials.some((m) => m.id === material.id)) continue;
    push(changes, `material.${material.id}`, null, material.base_color);
    push(changes, `${material.id}.textures`, null, textures(material.textures));
  }
  for (const material of before.materials) {
    if (!after.materials.some((m) => m.id === material.id)) {
      push(changes, `material.${material.id}`, material.base_color, null);
    }
  }
  emit(out, changes);

  changes = [];
  for (const object of after.objects) {
    if (!before.objects.some((o) => o.id === object.id)) push(changes, object.name, null, objectKind(object));
  }
  for (const object of before.objects) {
    if (!after.objects.some((o) => o.id === object.id)) push(changes, object.name, objectKind(object), null);
  }
  emit(out, changes);

  changes = [];
  const x = before.environment ?? { intensity: 1, rotation: 0 };
  const y = after.environment ?? { intensity: 1, rotation: 0 };
  push(changes, "env.sky", x.sky_asset ?? null, y.sky_asset ?? null);
  push(changes, "env.intensity", fmt.num(x.intensity), fmt.num(y.intensity));
  push(changes, "env.rotation", fmt.num(x.rotation), fmt.num(y.rotation));
  push(changes, "env.cyclorama", x.cyclorama_color ?? null, y.cyclorama_color ?? null);
  push(changes, "env.reflections", x.reflections ?? null, y.reflections ?? null);
  push(changes, "env.gradient", x.sky ? skyText(x.sky) : null, y.sky ? skyText(y.sky) : null);
  push(changes, "env.haze", x.haze ? hazeText(x.haze) : null, y.haze ? hazeText(y.haze) : null);
  push(changes, "env.cues", x.cues?.length ? String(x.cues.length) : null, y.cues?.length ? String(y.cues.length) : null);
  push(changes, "camera.active", before.active_camera ?? null, after.active_camera ?? null);
  emit(out, changes);

  const a = before.timeline;
  const b = after.timeline;
  changes = [];
  push(changes, "timeline.fps", String(a.fps), String(b.fps));
  push(changes, "timeline.frames", String(a.frames), String(b.frames));
  push(changes, "timeline.loop", String(a.loop ?? true), String(b.loop ?? true));
  for (const track of b.tracks) {
    const old = a.tracks.find((t) => t.id === track.id);
    push(changes, `${track.label}.keys`, old ? keys(old) : null, keys(track));
  }
  for (const track of a.tracks) {
    if (!b.tracks.some((t) => t.id === track.id)) push(changes, `${track.label}.keys`, keys(track), null);
  }
  emit(out, changes);

  if (JSON.stringify(before.shots ?? null) !== JSON.stringify(after.shots ?? null)) {
    const shotChanges: Change[] = [];
    push(
      shotChanges,
      "shots",
      before.shots ? `${before.shots.length} shots` : null,
      after.shots ? `${after.shots.length} shots` : null,
    );
    emit(out, shotChanges);
  }
}

function emit(diff: SceneDiff, changes: Change[]) {
  if (changes.length === 0) return;
  const side = (i: 1 | 2) =>
    changes.filter((c) => c[i] !== null).map((c) => ({ key: c[0], value: c[i]! }));
  const old = side(1);
  const next = side(2);
  // The counts are the rows a diff card shows, not the number of values in them.
  if (old.length) {
    diff.removed += 1;
    diff.lines.push({ sign: "-", fields: old });
  }
  if (next.length) {
    diff.added += 1;
    const comment = next.some((f) => f.key === "knurlPitch")
      ? "mm"
      : next.some((f) => f.key === "post.ao")
        ? "contact occlusion"
        : undefined;
    diff.lines.push(comment ? { sign: "+", fields: next, comment } : { sign: "+", fields: next });
  }
}

export function diff(before: SceneDocument, after: SceneDocument): SceneDiff {
  const out: SceneDiff = { lines: [], added: 0, removed: 0 };
  const grouped = new Set<string>();

  for (const material of after.materials) {
    const changes: Change[] = [];
    const prefix = material.diff_key ?? material.id;
    const old = before.materials.find((m) => m.id === material.id);
    if (old) {
      for (const name of ["roughness", "metallic", "anisotropy"] as const) {
        push(changes, `${prefix}.${name}`, fmt.num(old[name]), fmt.num(material[name]));
      }
      push(changes, `${prefix}.bump`, maybe(old.bump), maybe(material.bump));
      push(changes, `${prefix}.albedo`, old.base_color, material.base_color);
      materialExtras(changes, prefix, old, material);
    }
    for (const object of after.objects) {
      if (object.material === material.id) {
        const previous = before.objects.find((o) => o.id === object.id);
        modifierChanges(changes, previous?.modifiers ?? [], object.modifiers ?? []);
        grouped.add(object.id);
      }
    }
    emit(out, changes);
  }

  for (const object of after.objects) {
    const old = before.objects.find((o) => o.id === object.id);
    if (!old) continue;
    const changes: Change[] = [];
    const key = object.diff_key ?? object.name;
    const transforms: [string, Vec3, Vec3][] = [
      ["pos", old.transform.position, object.transform.position],
      ["rot", old.transform.rotation, object.transform.rotation],
      ["scale", old.transform.scale, object.transform.scale],
    ];
    for (const [name, from, to] of transforms) {
      push(changes, `${key}.${name}`, fmt.vec3(from), fmt.vec3(to));
    }
    if (old.light && object.light) {
      push(changes, `${key}.kelvin`, fmt.num(old.light.kelvin), fmt.num(object.light.kelvin));
      push(changes, `${key}.intensity`, fmt.num(old.light.intensity), fmt.num(object.light.intensity));
    }
    if (old.camera && object.camera) {
      push(changes, "camera.focalMm", fmt.num(old.camera.focal_mm), fmt.num(object.camera.focal_mm));
      push(changes, "camera.aperture", fmt.num(old.camera.aperture), fmt.num(object.camera.aperture));
      push(changes, "camera.iso", fmt.num(old.camera.iso), fmt.num(object.camera.iso));
    }
    push(changes, `${object.name}.visible`, String(old.visible), String(object.visible));
    if (!grouped.has(object.id)) {
      modifierChanges(changes, old.modifiers ?? [], object.modifiers ?? []);
    }
    objectExtras(changes, key, old, object);
    emit(out, changes);
  }

  const a = before.post;
  const b = after.post;
  const changes: Change[] = [];
  push(changes, "post.ao", maybe(a.ao), maybe(b.ao));
  push(changes, "post.aoEnabled", String(a.ao_enabled), String(b.ao_enabled));
  push(changes, "post.exposureEv", fmt.num(a.exposure_ev), fmt.num(b.exposure_ev));
  emit(out, changes);
  structural(out, before, after);
  return out;
}

// Semantic scene diff. Mirrors crates/studio-cmd/src/diff.rs.

import * as fmt from "./format";
import type { DiffLine, Modifier, SceneDocument, Vec3 } from "./types";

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
    emit(out, changes);
  }

  const a = before.post;
  const b = after.post;
  const changes: Change[] = [];
  push(changes, "post.ao", maybe(a.ao), maybe(b.ao));
  push(changes, "post.aoEnabled", String(a.ao_enabled), String(b.ao_enabled));
  push(changes, "post.exposureEv", fmt.num(a.exposure_ev), fmt.num(b.exposure_ev));
  emit(out, changes);
  return out;
}

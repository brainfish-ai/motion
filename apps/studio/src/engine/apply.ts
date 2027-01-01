// Applies one command to a mutable document. Mirrors crates/studio-cmd/src/apply.rs.

import * as fmt from "./format";
import { applyScene } from "./scene";
import type { Command, Modifier, ModifierKind, SceneDocument, SceneObject, Vec3 } from "./types";

export class CommandError extends Error {
  /** The script line holding the refused value, when a script edit caused this. */
  line?: number;
}

const invalid = (message: string) => new CommandError(message);

/** Metres from the origin, per axis. */
export const POSITION_LIMIT = 100;
export const SCALE_MIN = 0.01;
export const SCALE_MAX = 20;

export const NOT_DRAGGABLE = "can’t be dragged on the sample image";

/**
 * A part baked into a pre-rendered sample picture cannot be transformed while the picture is
 * shown, or the data would drift from what is seen. Once the scene holds real geometry the 3D
 * viewport draws it, and everything can move.
 */
export const fixedOnSample = (doc: SceneDocument, object: SceneObject) =>
  !!object.baked && doc.render_asset !== null && doc.objects.every((o) => !o.geometry && !o.svg && !o.text);

export const MODIFIER_LABELS: Record<ModifierKind, string> = {
  bevel: "Bevel",
  radial_knurl: "Radial Knurl",
  subdivision: "Subdivision",
  mirror: "Mirror",
  array: "Array",
};

export function defaultParams(kind: ModifierKind): Record<string, number> {
  switch (kind) {
    case "bevel":
      return { segments: 3, width_mm: 0.6 };
    case "radial_knurl":
      return { depth_mm: 0.35, pitch_mm: 0.8, teeth: 48 };
    case "subdivision":
      return { levels: 2 };
    case "mirror":
      return { axis: 0 };
    case "array":
      return { count: 3, offset_mm: 20 };
  }
}

export function range(name: string, v: number, min: number, max: number): number {
  if (Number.isFinite(v) && v >= min && v <= max) return v;
  throw invalid(`${name} must be between ${fmt.num(min)} and ${fmt.num(max)}`);
}

export const unit = (name: string, v: number) => range(name, v, 0, 1);

function number(name: string, v: unknown): number {
  if (typeof v !== "number") throw invalid(`${name} expects a number`);
  return v;
}

function boolean(name: string, v: unknown): boolean {
  if (typeof v !== "boolean") throw invalid(`${name} expects true or false`);
  return v;
}

function find(doc: SceneDocument, id: string): SceneObject {
  const object = doc.objects.find((o) => o.id === id);
  if (!object) throw invalid(`unknown object \`${id}\``);
  return object;
}

export function editable(doc: SceneDocument, id: string): SceneObject {
  const object = find(doc, id);
  if (object.locked) throw invalid(`\`${object.name}\` is locked`);
  return object;
}

function findModifier(object: SceneObject, id: string): Modifier {
  const modifier = object.modifiers?.find((m) => m.id === id);
  if (!modifier) throw invalid(`unknown modifier \`${id}\``);
  return modifier;
}

export function modifierParam(param: string, value: number): number {
  const rules: Record<string, [number, number, boolean]> = {
    pitch_mm: [0, 3, false],
    depth_mm: [0, 5, false],
    teeth: [3, 200, true],
    segments: [1, 12, true],
    width_mm: [0, 10, false],
    levels: [0, 5, true],
    axis: [0, 2, true],
    count: [1, 400, true],
    offset_mm: [0, 500, false],
  };
  const rule = rules[param];
  if (!rule) throw invalid(`unknown modifier parameter \`${param}\``);
  const [min, max, whole] = rule;
  return range(param, whole ? Math.round(value) : value, min, max);
}

export function checkTransform(position?: Vec3, rotation?: Vec3, scale?: Vec3) {
  position?.forEach((v) => range("position", v, -POSITION_LIMIT, POSITION_LIMIT));
  if (rotation?.some((n) => !Number.isFinite(n) || Math.abs(n) > 1e6)) {
    throw invalid("rotation is out of range");
  }
  scale?.forEach((v) => range("scale", v, SCALE_MIN, SCALE_MAX));
}

export interface Applied {
  label: string;
  inverse: Command;
}

/** `pos` is read as `position`, as the desktop app reads it. */
function canonical(command: Command): Command {
  const rename = <T extends object>(fields: T): T => {
    const { pos, ...rest } = fields as T & { pos?: Vec3 };
    return pos === undefined ? fields : ({ ...rest, position: pos } as T);
  };
  const next = rename(command);
  return next.type === "AddObject" && next.transform ? { ...next, transform: rename(next.transform) } : next;
}

export function apply(doc: SceneDocument, written: Command): Applied {
  const command = canonical(written);
  switch (command.type) {
    case "SetMaterialParam": {
      const m = doc.materials.find((m) => m.id === command.material);
      if (!m) throw invalid(`unknown material \`${command.material}\``);
      const { param, value } = command;
      const locked = doc.objects.find((o) => o.locked && o.material === m.id);
      if (locked) throw invalid(`\`${locked.name}\` is locked, so its material \`${m.name}\` cannot change`);
      let previous: number | string | null;
      if (param === "base_color") {
        if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) {
          throw invalid("base_color expects #rrggbb");
        }
        previous = m.base_color;
        m.base_color = value.toLowerCase();
      } else if (param === "bump") {
        previous = m.bump ?? null;
        if (value === null) delete m.bump;
        else m.bump = unit(param, number(param, value));
      } else {
        previous = m[param];
        m[param] = unit(param, number(param, value));
      }
      return {
        label: `Set ${m.name} ${param} → ${fmt.value(value)}`,
        inverse: { ...command, value: previous },
      };
    }
    case "SetTransform": {
      const object = editable(doc, command.object);
      const old = object.transform;
      checkTransform(command.position, command.rotation, command.scale);
      object.transform = {
        position: command.position ?? old.position,
        rotation: command.rotation ?? old.rotation,
        scale: command.scale ?? old.scale,
      };
      const inverse: Command = { type: "SetTransform", object: command.object };
      if (command.position) inverse.position = old.position;
      if (command.rotation) inverse.rotation = old.rotation;
      if (command.scale) inverse.scale = old.scale;
      return { label: `Transform ${object.name}`, inverse };
    }
    case "MoveLight": {
      const object = editable(doc, command.light);
      if (!object.light) throw invalid(`\`${command.light}\` is not a light`);
      command.position.forEach((v) => range("light position", v, -100, 100));
      const old: Vec3 = object.transform.position;
      object.transform = { ...object.transform, position: command.position };
      return {
        label: `Move ${object.name} → ${fmt.vec3(command.position)}`,
        inverse: { ...command, position: old },
      };
    }
    case "SetLightParam": {
      const object = editable(doc, command.light);
      if (!object.light) throw invalid(`\`${command.light}\` is not a light`);
      const [min, max] = command.param === "intensity" ? [0, 10] : [1000, 12000];
      const old = object.light[command.param];
      object.light[command.param] = range(command.param, command.value, min, max);
      return {
        label: `Set ${object.name} ${command.param} → ${fmt.num(command.value)}`,
        inverse: { ...command, value: old },
      };
    }
    case "SetCameraParam": {
      const object = editable(doc, command.camera);
      if (!object.camera) throw invalid(`\`${command.camera}\` is not a camera`);
      const limits = { focal_mm: [10, 200], aperture: [1, 32], iso: [50, 12800], ortho_height: [0.001, 200] } as const;
      const [min, max] = limits[command.param];
      const old = command.param === "ortho_height" ? (object.camera.ortho_height ?? 4) : object.camera[command.param];
      object.camera[command.param] = range(command.param, command.value, min, max);
      return {
        label: `Set ${object.name} ${command.param} → ${fmt.num(command.value)}`,
        inverse: { ...command, value: old },
      };
    }
    case "AddModifier": {
      const object = editable(doc, command.object);
      const label = MODIFIER_LABELS[command.kind];
      if (!label) throw invalid(`unknown modifier kind \`${command.kind}\``);
      if (object.modifiers?.some((m) => m.id === command.kind)) {
        throw invalid(`${object.name} already has a ${label} modifier`);
      }
      (object.modifiers ??= []).push({
        id: command.kind,
        kind: command.kind,
        label,
        enabled: true,
        params: defaultParams(command.kind),
      });
      return {
        label: `Add ${label} to ${object.name}`,
        inverse: { type: "RemoveModifier", object: command.object, modifier: command.kind },
      };
    }
    case "RemoveModifier": {
      const object = editable(doc, command.object);
      const index = object.modifiers?.findIndex((m) => m.id === command.modifier) ?? -1;
      if (index < 0) throw invalid(`unknown modifier \`${command.modifier}\``);
      const [removed] = object.modifiers!.splice(index, 1);
      if (object.modifiers!.length === 0) delete object.modifiers;
      return {
        label: `Remove ${removed.label} from ${object.name}`,
        inverse: { type: "RestoreModifier", object: command.object, modifier: removed, index },
      };
    }
    case "RestoreModifier": {
      const object = editable(doc, command.object);
      if (object.modifiers?.some((m) => m.id === command.modifier.id)) {
        throw invalid("modifier already exists");
      }
      Object.entries(command.modifier.params).forEach(([k, v]) => modifierParam(k, v));
      const list = (object.modifiers ??= []);
      list.splice(Math.min(command.index, list.length), 0, structuredClone(command.modifier));
      return {
        label: `Restore ${command.modifier.label} on ${object.name}`,
        inverse: { type: "RemoveModifier", object: command.object, modifier: command.modifier.id },
      };
    }
    case "SetModifierParam": {
      const checked = modifierParam(command.param, command.value);
      const target = findModifier(editable(doc, command.object), command.modifier);
      if (!(command.param in target.params)) {
        throw invalid(`${target.label} has no parameter \`${command.param}\``);
      }
      const old = target.params[command.param];
      target.params[command.param] = checked;
      return {
        label: `Set ${target.label} ${command.param} → ${fmt.num(checked)}`,
        inverse: { ...command, value: old },
      };
    }
    case "SetModifierEnabled": {
      const object = editable(doc, command.object);
      const target = findModifier(object, command.modifier);
      const old = target.enabled;
      target.enabled = command.enabled;
      return {
        label: `${command.enabled ? "Enable" : "Disable"} ${target.label} on ${object.name}`,
        inverse: { ...command, enabled: old },
      };
    }
    case "SetVisibility": {
      const object = find(doc, command.object);
      const old = object.visible;
      object.visible = command.visible;
      return {
        label: `${command.visible ? "Show" : "Hide"} ${object.name}`,
        inverse: { ...command, visible: old },
      };
    }
    case "SetLocked": {
      const object = find(doc, command.object);
      const old = object.locked;
      object.locked = command.locked;
      return {
        label: `${command.locked ? "Lock" : "Unlock"} ${object.name}`,
        inverse: { ...command, locked: old },
      };
    }
    case "SetPostParam": {
      const { param, value } = command;
      let previous: number | boolean | null;
      if (param === "ao") {
        previous = doc.post.ao;
        doc.post.ao = value === null ? null : unit(param, number(param, value));
      } else if (param === "ao_enabled") {
        previous = doc.post.ao_enabled;
        doc.post.ao_enabled = boolean(param, value);
      } else {
        previous = doc.post.exposure_ev;
        doc.post.exposure_ev = range(param, number(param, value), -4, 4);
      }
      return {
        label: `Set post ${param} → ${fmt.value(value)}`,
        inverse: { ...command, value: previous },
      };
    }
    case "SetRenderParam": {
      const { param, value } = command;
      const render = doc.render;
      const old = render[param];
      if (param === "shading") {
        if (value !== "solid" && value !== "lit" && value !== "path_trace") {
          throw invalid("shading is solid, lit or path_trace");
        }
        render.shading = value;
      } else if (param === "path_tracer") {
        render.path_tracer = boolean(param, value);
      } else if (param === "bounces") {
        render.bounces = Math.floor(range(param, number(param, value), 1, 16));
      } else {
        render.max_spp = Math.floor(range(param, number(param, value), 16, 4096));
      }
      return {
        label: `Set render ${param} → ${param === "shading" ? fmt.SHADING_LABELS[render.shading] : fmt.value(value)}`,
        inverse: { ...command, value: old },
      };
    }
    case "SelectNode":
    case "UpdateSceneScript":
    case "RevertTurn":
    case "CreateBranch":
    case "SwitchBranch":
      throw invalid("command is handled by the engine");
    default:
      return applyScene(doc, command);
  }
}

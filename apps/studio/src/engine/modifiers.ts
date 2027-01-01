// The managed `modifiers` property of the main scene script: edits to a modifier stack that no
// other literal in the scripts can express. Mirrors crates/studio-cmd/src/modifiers.rs.

import { CommandError, defaultParams, MODIFIER_LABELS, modifierParam } from "./apply";
import * as fmt from "./format";
import { codeMask, findBlock } from "./script";
import type { Modifier, ModifierKind, SceneDocument, SceneObject } from "./types";

const KINDS: Record<ModifierKind, string> = {
  bevel: "bevel",
  radial_knurl: "radialKnurl",
  subdivision: "subdivision",
  mirror: "mirror",
  array: "array",
};

const PARAMS: Record<string, string> = {
  axis: "axis",
  count: "count",
  depth_mm: "depthMm",
  levels: "levels",
  offset_mm: "offsetMm",
  pitch_mm: "pitchMm",
  segments: "segments",
  teeth: "teeth",
  width_mm: "widthMm",
};

export const AXIS_NAMES = ["x", "y", "z"];

type Literal = number | string | boolean | Literal[] | { [key: string]: Literal };

interface Entry {
  name: string;
  value: Literal;
  /** Character range of `name: value`. */
  start: number;
  end: number;
}

interface Managed {
  /** The `{` and `}` of the modifiers object. */
  open: number;
  close: number;
  /** Start of the whole property or statement. */
  start: number;
  entries: Entry[];
}

function lineError(source: string, offset: number, message: string): CommandError {
  const error = new CommandError(message);
  error.line = source.slice(0, offset).split("\n").length;
  return error;
}

/** Offset of the next code character at or after `i`, skipping whitespace and comments. */
function skip(source: string, i: number): number {
  for (;;) {
    while (i < source.length && /\s/.test(source[i])) i++;
    if (source.startsWith("//", i)) {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
    } else return i;
  }
}

/** A plain data literal: numbers, strings, booleans, arrays and objects. */
function literal(source: string, at: number): { value: Literal; end: number } {
  const fail = () => lineError(source, at, "`modifiers` holds plain values only");
  let i = skip(source, at);
  const c = source[i];
  if (c === "{" || c === "[") {
    const close = c === "{" ? "}" : "]";
    const object: Record<string, Literal> = {};
    const array: Literal[] = [];
    i = skip(source, i + 1);
    while (source[i] !== close) {
      if (i >= source.length) throw fail();
      let key = "";
      if (c === "{") {
        const found = /^(?:([A-Za-z_$][\w$]*)|"([^"\\\n]*)"|'([^'\\\n]*)')/.exec(source.slice(i));
        if (!found) throw fail();
        key = found[1] ?? found[2] ?? found[3];
        i = skip(source, i + found[0].length);
        if (source[i] !== ":") throw fail();
        i++;
      }
      const item = literal(source, i);
      if (c === "{") object[key] = item.value;
      else array.push(item.value);
      i = skip(source, item.end);
      if (source[i] === ",") i = skip(source, i + 1);
      else if (source[i] !== close) throw fail();
    }
    return { value: c === "{" ? object : array, end: i + 1 };
  }
  const found = /^(?:"([^"\\\n]*)"|'([^'\\\n]*)'|(true|false)\b|([+-]?(?:\d+(?:\.\d*)?|\.\d+)))/.exec(source.slice(i));
  if (!found) throw fail();
  const value = found[1] ?? found[2] ?? (found[3] ? found[3] === "true" : Number(found[4]));
  return { value, end: i + found[0].length };
}

/** The object literal of `export default …({ … })`, as the offsets of its braces. */
function sceneObject(source: string, mask: boolean[]): [number, number] | null {
  const block = findBlock(source, "export default");
  if (!block) return null;
  let depth = 0;
  let open = -1;
  for (let i = block[0]; i < block[1]; i++) {
    if (!mask[i]) continue;
    if (source[i] === "{") {
      if (open < 0) open = i;
      depth++;
    } else if (source[i] === "}" && --depth === 0) return [open, i];
  }
  return null;
}

function managed(source: string): Managed | null {
  const { mask } = codeMask(source);
  const found = [...source.matchAll(/\bmodifiers\s*[:=]\s*(?=\{)/g)].find((m) => mask[m.index]);
  if (!found) return null;
  const open = found.index + found[0].length;
  const entries: Entry[] = [];
  let i = skip(source, open + 1);
  while (source[i] !== "}") {
    const key = /^(?:([A-Za-z_$][\w$]*)|"([^"\\\n]*)"|'([^'\\\n]*)')/.exec(source.slice(i));
    const colon = key ? skip(source, i + key[0].length) : i;
    if (!key || source[colon] !== ":") throw lineError(source, i, "`modifiers` lists one stack per object name");
    const item = literal(source, colon + 1);
    entries.push({ name: key[1] ?? key[2] ?? key[3], value: item.value, start: i, end: item.end });
    i = skip(source, item.end);
    if (source[i] === ",") i = skip(source, i + 1);
    else if (source[i] !== "}") throw lineError(source, i, "expected `,` or `}` in `modifiers`");
  }
  const declaration = source.lastIndexOf("export const ", found.index);
  const start = declaration >= 0 && /^export const \s*$/.test(source.slice(declaration, found.index)) ? declaration : found.index;
  return { open, close: i, start, entries };
}

/** Names of the objects whose stacks the script declares. */
export function declared(source: string): string[] {
  try {
    return managed(source)?.entries.map((e) => e.name) ?? [];
  } catch {
    return [];
  }
}

/** Modifier ids that another literal in the scripts holds for this object. */
function boundModifiers(doc: SceneDocument, object: string): Map<string, Set<string>> {
  const bound = new Map<string, Set<string>>();
  for (const { target } of doc.bindings) {
    if (target.kind !== "modifier" || target.object !== object) continue;
    const params = bound.get(target.modifier) ?? new Set<string>();
    bound.set(target.modifier, params.add(target.param));
  }
  return bound;
}

/** A modifier as plain script data, with the script's names. */
export function modifierFields(m: Modifier, held?: Set<string>): Record<string, string | number | boolean> {
  const fields: Record<string, string | number | boolean> = { type: KINDS[m.kind] };
  if (!m.enabled) fields.enabled = false;
  for (const param of Object.keys(m.params).sort()) {
    if (held?.has(param)) continue;
    fields[PARAMS[param]] = param === "axis" ? (AXIS_NAMES[m.params[param]] ?? "x") : m.params[param];
  }
  return fields;
}

/** The entry that describes an object's stack, or `null` when there is nothing to say. */
function describe(doc: SceneDocument, object: SceneObject): string | null {
  const bound = boundModifiers(doc, object.id);
  const items = (object.modifiers ?? []).map((m) => {
    const fields = Object.entries(modifierFields(m, bound.get(m.id))).map(
      ([key, value]) => `${key}: ${typeof value === "number" ? fmt.num(value) : JSON.stringify(value)}`,
    );
    return `{ ${fields.join(", ")} }`;
  });
  for (const id of bound.keys()) {
    if (!object.modifiers?.some((m) => m.id === id)) {
      items.push(`{ type: "${KINDS[id as ModifierKind] ?? id}", removed: true }`);
    }
  }
  if (!items.length) return null;
  const key = /^[A-Za-z_$][\w$]*$/.test(object.name) ? object.name : `"${object.name}"`;
  return `${key}: [\n${items.map((item) => `      ${item},`).join("\n")}\n    ]`;
}

/** Writes, replaces or removes one object's entry. */
function write(source: string, name: string, text: string | null): string {
  const block = managed(source);
  const entry = block?.entries.find((e) => e.name === name);
  if (block && entry) {
    if (text !== null) return source.slice(0, entry.start) + text + source.slice(entry.end);
    if (block.entries.length === 1) {
      const from = source.lastIndexOf("\n", block.start) + 1;
      let to = block.close + 1;
      if (source[to] === ";" || source[to] === ",") to++;
      if (source[to] === "\n") to++;
      return source.slice(0, from).replace(/\n\n$/, "\n") + source.slice(to);
    }
    const from = source.lastIndexOf("\n", entry.start) + 1;
    let to = entry.end;
    if (source[to] === ",") to++;
    if (source[to] === "\n") to++;
    return source.slice(0, from) + source.slice(to);
  }
  if (text === null) return source;
  if (block) {
    const last = block.entries.at(-1);
    const comma = last && source[skip(source, last.end)] !== "," ? "," : "";
    const head = last ? source.slice(0, last.end) + comma + source.slice(last.end, block.close) : source.slice(0, block.close);
    return `${head.replace(/[ \t\n]*$/, "")}\n    ${text},\n  ${source.slice(block.close)}`;
  }
  const { mask } = codeMask(source);
  const scene = sceneObject(source, mask);
  if (!scene) return `${source.trimEnd()}\n\nexport const modifiers = {\n    ${text},\n  };\n`;
  const [open, close] = scene;
  let last = close - 1;
  while (last > open && (!mask[last] || /\s/.test(source[last]))) last--;
  const comma = last === open || source[last] === "," ? "" : ",";
  const head = source.slice(0, last + 1) + comma + source.slice(last + 1, close);
  return `${head.replace(/[ \t\n]*$/, "")}\n  modifiers: {\n    ${text},\n  },\n${source.slice(close)}`;
}

const stackKey = (doc: SceneDocument, id: string) => {
  const object = doc.objects.find((o) => o.id === id)!;
  return describe(doc, object);
};

/** Rewrites the entries of objects whose modifier stack changed between two documents. */
export function syncModifiers(before: SceneDocument, after: SceneDocument): void {
  const script = after.scripts.find((s) => s.name === after.main_script);
  if (!script) return;
  for (const object of after.objects) {
    if (!before.objects.some((o) => o.id === object.id)) continue;
    const next = describe(after, object);
    if (stackKey(before, object.id) === next) continue;
    try {
      script.source = write(script.source, object.name, next);
    } catch {
      // A block the user left half-typed is not overwritten.
    }
  }
}

function stack(
  doc: SceneDocument,
  object: SceneObject,
  value: Literal | undefined,
  fail: (message: string) => CommandError,
): Modifier[] {
  const bound = boundModifiers(doc, object.id);
  const current = object.modifiers ?? [];
  const items = value === undefined ? [] : value;
  if (!Array.isArray(items)) throw fail(`\`${object.name}\` expects a list of modifiers`);
  const next: Modifier[] = [];
  const removed = new Set<string>();
  const listed = new Set<string>();
  for (const item of items) {
    if (typeof item !== "object" || Array.isArray(item)) throw fail("each modifier is `{ type: … }`");
    const { type, enabled = true, removed: gone = false, ...params } = item;
    const kind = (Object.keys(KINDS) as ModifierKind[]).find((k) => KINDS[k] === type);
    if (!kind) throw fail(`unknown modifier type \`${String(type)}\``);
    if (listed.has(kind)) throw fail(`${object.name} lists ${MODIFIER_LABELS[kind]} twice`);
    listed.add(kind);
    if (gone === true) {
      removed.add(kind);
      continue;
    }
    if (typeof enabled !== "boolean") throw fail("enabled expects true or false");
    const existing = current.find((m) => m.id === kind);
    const merged = { ...(existing?.params ?? defaultParams(kind)) };
    for (const [key, raw] of Object.entries(params)) {
      const param = Object.keys(PARAMS).find((p) => PARAMS[p] === key);
      if (!param || !(param in merged)) throw fail(`${MODIFIER_LABELS[kind]} has no parameter \`${key}\``);
      if (bound.get(kind)?.has(param)) throw fail(`\`${key}\` is set by its own line in the script; change it there`);
      const number = param === "axis" && typeof raw === "string" ? AXIS_NAMES.indexOf(raw.toLowerCase()) : raw;
      if (typeof number !== "number" || (param === "axis" && number < 0)) {
        throw fail(param === "axis" ? 'axis is "x", "y" or "z"' : `${key} expects a number`);
      }
      merged[param] = modifierParam(param, number);
    }
    next.push({ id: kind, kind, label: existing?.label ?? MODIFIER_LABELS[kind], enabled, params: merged });
  }
  // Modifiers the rest of the script declares stay unless the entry removes them.
  for (const id of bound.keys()) {
    if (listed.has(id) || removed.has(id)) continue;
    const kind = id as ModifierKind;
    const existing = current.find((m) => m.id === id);
    const at = existing ? Math.min(current.indexOf(existing), next.length) : next.length;
    next.splice(at, 0, existing ?? { id, kind, label: MODIFIER_LABELS[kind], enabled: true, params: defaultParams(kind) });
  }
  return next;
}

/** Applies what changed in the main script's `modifiers` property to the document. */
export function readModifiers(doc: SceneDocument, previous: string, source: string): void {
  let before: Entry[] = [];
  try {
    before = managed(previous)?.entries ?? [];
  } catch {
    // The stored source was half-typed; every entry in the new one counts as changed.
  }
  const after = managed(source)?.entries ?? [];
  const names = new Set([...before, ...after].map((e) => e.name));
  for (const name of names) {
    const entry = after.find((e) => e.name === name);
    const old = before.find((e) => e.name === name);
    if (entry && old && JSON.stringify(entry.value) === JSON.stringify(old.value)) continue;
    const at = entry?.start ?? 0;
    const fail = (message: string) => lineError(source, at, message);
    const object = doc.objects.find((o) => o.name === name);
    if (!object) {
      if (!entry) continue;
      throw fail(`unknown object \`${name}\``);
    }
    let next: Modifier[];
    try {
      next = stack(doc, object, entry?.value, fail);
    } catch (error) {
      if (error instanceof CommandError) error.line ??= source.slice(0, at).split("\n").length;
      throw error;
    }
    if (JSON.stringify(next) === JSON.stringify(object.modifiers ?? [])) continue;
    if (object.locked) throw fail(`\`${object.name}\` is locked`);
    if (next.length) object.modifiers = next;
    else delete object.modifiers;
  }
}

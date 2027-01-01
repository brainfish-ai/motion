// Two-way binding between literals in a scene script and document values.
// Mirrors crates/studio-cmd/src/script.rs. This is not a TypeScript compiler.

import * as fmt from "./format";
import type { BindingTarget, Diagnostic, SceneDocument, ScriptBinding, Vec3 } from "./types";

export type BoundValue = number | string | Vec3;

/** `false` marks characters inside comments and string contents. */
export function codeMask(source: string): { mask: boolean[]; error?: { offset: number; message: string } } {
  const mask = new Array<boolean>(source.length).fill(true);
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") mask[i++] = false;
    } else if (c === "/" && source[i + 1] === "*") {
      const found = source.indexOf("*/", i + 2);
      const stop = found < 0 ? source.length : found + 2;
      mask.fill(false, i, stop);
      if (found < 0) return { mask, error: { offset: i, message: "unterminated comment" } };
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      const start = i++;
      for (;;) {
        const d = source[i];
        if (d === undefined || (d === "\n" && c !== "`")) {
          return { mask, error: { offset: start, message: "unterminated string" } };
        }
        if (d === "\\") {
          mask[i] = false;
          if (i + 1 < source.length) mask[i + 1] = false;
          i += 2;
        } else if (d === c) {
          i++;
          break;
        } else {
          mask[i++] = false;
        }
      }
    } else {
      i++;
    }
  }
  return { mask };
}

export const lineCount = (doc: SceneDocument) =>
  doc.scripts.reduce((total, s) => total + s.source.trimEnd().split("\n").length, 0);

const lineOf = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

export function checkSyntax(file: string, source: string): Diagnostic[] {
  const at = (offset: number, message: string): Diagnostic[] => [
    { file, line: lineOf(source, offset), message },
  ];
  if (!source.trim()) return at(0, "file is empty, so the scene keeps its last values");
  const { mask, error } = codeMask(source);
  if (error) return at(error.offset, error.message);
  const close: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  const stack: { expected: string; offset: number }[] = [];
  for (let i = 0; i < source.length; i++) {
    if (!mask[i]) continue;
    const c = source[i];
    if (close[c]) stack.push({ expected: close[c], offset: i });
    else if (c === "}" || c === ")" || c === "]") {
      if (stack.pop()?.expected !== c) return at(i, `unexpected \`${c}\``);
    }
  }
  const open = stack.pop();
  if (open) return at(open.offset, `missing \`${open.expected}\``);
  const exports = [...source.matchAll(/\bexport\b/g)].some((found) => mask[found.index]);
  return exports ? [] : at(0, "nothing is exported, so the scene keeps its last values");
}

/** Character range of the statement or property block that starts at `anchor`. */
export function findBlock(source: string, anchor: string): [number, number] | null {
  const { mask } = codeMask(source);
  let found = source.indexOf(anchor);
  while (found >= 0 && !mask[found]) found = source.indexOf(anchor, found + 1);
  if (found < 0) return null;
  const start = source.lastIndexOf("\n", found) + 1;
  const lineEnd = (from: number) => {
    const p = source.indexOf("\n", from);
    return p < 0 ? source.length : p;
  };
  let depth = 0;
  let opened = false;
  for (let i = found; i < source.length; i++) {
    const c = source[i];
    if (c === "\n" && !opened) return [start, i];
    if (!mask[i]) continue;
    if (c === "{" || c === "(" || c === "[") {
      depth++;
      opened = true;
    } else if (c === "}" || c === ")" || c === "]") {
      depth--;
      if (opened && depth <= 0) return [start, lineEnd(i)];
    }
  }
  return [start, source.length];
}

/** Character range of the literal assigned to `key` inside the anchored block. */
function findLiteral(source: string, anchor: string, key: string): [number, number] | null {
  const block = findBlock(source, anchor);
  if (!block) return null;
  const [start, end] = block;
  const { mask } = codeMask(source);
  const ident = /[A-Za-z0-9_]/;
  for (let at = source.indexOf(key, start); at >= 0 && at < end; at = source.indexOf(key, at + 1)) {
    if (!mask[at] || (at > 0 && ident.test(source[at - 1]))) continue;
    let i = at + key.length;
    while (source[i] === " ") i++;
    if (source[i] !== ":") continue;
    i++;
    while (source[i] === " ") i++;
    const from = i;
    let to: number;
    const c = source[i];
    if (c === '"' || c === "'") {
      const p = source.slice(i + 1, end).indexOf(c);
      if (p < 0) return null;
      to = i + 2 + p;
    } else if (c === "[") {
      const p = source.slice(i, end).indexOf("]");
      if (p < 0) return null;
      to = i + p + 1;
    } else {
      while (i < end && /[A-Za-z0-9+\-._]/.test(source[i])) i++;
      to = i;
    }
    return to > from ? [from, to] : null;
  }
  return null;
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

function parseNumber(text: string): number | null {
  return NUMBER.test(text) ? Number(text) : null;
}

export function read(source: string, binding: ScriptBinding): BoundValue | null {
  const range = findLiteral(source, binding.block, binding.key);
  if (!range) return null;
  const literal = source.slice(...range);
  if (literal.startsWith('"') || literal.startsWith("'")) return literal.slice(1, -1);
  if (literal.startsWith("[")) {
    const parts = literal
      .slice(1, -1)
      .split(",")
      .map((p) => parseNumber(p.trim()));
    return parts.length === 3 && parts.every((p) => p !== null) ? (parts as Vec3) : null;
  }
  return parseNumber(literal);
}

export function literalLine(source: string, binding: ScriptBinding): number | undefined {
  const range = findLiteral(source, binding.block, binding.key);
  return range ? lineOf(source, range[0]) : undefined;
}

export function patch(source: string, binding: ScriptBinding, value: BoundValue): string | null {
  const range = findLiteral(source, binding.block, binding.key);
  if (!range) return null;
  const literal = Array.isArray(value)
    ? fmt.vec3(value, binding.min_decimals)
    : typeof value === "string"
      ? `"${value}"`
      : fmt.num(value, binding.min_decimals);
  return source.slice(0, range[0]) + literal + source.slice(range[1]);
}

export function same(a: BoundValue, b: BoundValue): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
  if (typeof a === "string" && typeof b === "string") return a.toLowerCase() === b.toLowerCase();
  if (Array.isArray(a) && Array.isArray(b)) return a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  return false;
}

/** The document value a binding points at. */
export function current(doc: SceneDocument, target: BindingTarget): BoundValue | null {
  const object = (id: string) => doc.objects.find((o) => o.id === id);
  switch (target.kind) {
    case "material": {
      const m = doc.materials.find((m) => m.id === target.material);
      if (!m) return null;
      switch (target.param) {
        case "roughness":
          return m.roughness;
        case "metallic":
          return m.metallic;
        case "anisotropy":
          return m.anisotropy;
        case "bump":
          return m.bump ?? null;
        case "base_color":
          return m.base_color;
        default:
          return null;
      }
    }
    case "modifier":
      return (
        object(target.object)?.modifiers?.find((m) => m.id === target.modifier)?.params[target.param] ??
        null
      );
    case "position":
      return object(target.object)?.transform.position ?? null;
    case "light": {
      const l = object(target.light)?.light;
      return l ? (target.param === "intensity" ? l.intensity : target.param === "kelvin" ? l.kelvin : null) : null;
    }
    case "camera": {
      const c = object(target.camera)?.camera;
      if (!c) return null;
      return target.param === "focal_mm"
        ? c.focal_mm
        : target.param === "aperture"
          ? c.aperture
          : target.param === "iso"
            ? c.iso
            : null;
    }
    case "post":
      return target.param === "ao"
        ? (doc.post.ao ?? 0)
        : target.param === "exposure_ev"
          ? doc.post.exposure_ev
          : null;
    case "size": {
      const size = object(target.object)?.size_mm;
      if (!size) return null;
      return target.dim === "radius" ? size.diameter / 2 : target.dim === "height" ? size.height : null;
    }
  }
}

/** Keeps notes such as `48-tooth` beside a knurl in step with its tooth count. */
export function syncNotes(before: SceneDocument, after: SceneDocument): void {
  for (const binding of after.bindings) {
    const { target } = binding;
    if (target.kind !== "modifier" || target.param !== "teeth") continue;
    const teeth = current(after, target);
    const script = after.scripts.find((s) => s.name === binding.script);
    if (typeof teeth !== "number" || teeth === current(before, target) || !script) continue;
    const block = findBlock(script.source, binding.block);
    if (!block) continue;
    const [start, end] = block;
    const { mask } = codeMask(script.source);
    const text = script.source
      .slice(start, end)
      .replace(/\d+-tooth/g, (note, at: number) => (mask[start + at] ? note : `${fmt.num(teeth)}-tooth`));
    script.source = script.source.slice(0, start) + text + script.source.slice(end);
  }
}

/**
 * Rewrites every bound literal whose value changed between two documents, except in the
 * script named `typed`, which the user is editing.
 */
export function sync(before: SceneDocument, after: SceneDocument, typed?: string): void {
  for (const binding of after.bindings) {
    if (binding.script === typed) continue;
    const old = current(before, binding.target);
    const next = current(after, binding.target);
    if (next === null || (old !== null && same(old, next))) continue;
    const script = after.scripts.find((s) => s.name === binding.script);
    if (!script) continue;
    const patched = patch(script.source, binding, next);
    if (patched !== null) script.source = patched;
  }
  syncNotes(before, after);
}

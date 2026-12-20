#!/usr/bin/env node
// Generate packages/scene/src/generated.ts from schema/*.schema.json (which
// is itself generated from the Rust spec, doc comments included).
//
//   npm run gen:types            # write the file
//   npm run gen:types -- --check # fail when the committed file is stale
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "packages/scene/src/generated.ts");
const load = (f) => JSON.parse(readFileSync(join(root, "schema", f), "utf8"));
const schemas = [
  ["Scene", load("scene.schema.json")],
  ["Patch", load("patch.schema.json")],
  ["Report", load("report.schema.json")],
  ["Checks", load("checks.schema.json")],
  ["VerifyReport", load("verify-report.schema.json")],
  ["TraceData", load("trace.schema.json")],
  ["SelfCheckReport", load("self-check.schema.json")],
];

const ident = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
const lit = (v) => JSON.stringify(v);

/** JSDoc block for a schema (description, range, default). */
function doc(s, pad, extra = []) {
  if (typeof s !== "object" || s === null) return "";
  const lines = [];
  if (s.description) lines.push(...s.description.split("\n"));
  lines.push(...extra);
  const range = [];
  if (s.minimum !== undefined) range.push(`min ${s.minimum}`);
  if (s.maximum !== undefined) range.push(`max ${s.maximum}`);
  if (range.length) {
    if (lines.length) lines.push("");
    lines.push(`Range: ${range.join(", ")}.`);
  }
  if (s.format === "uint32" || s.format === "uint8" || s.format === "uint64" || s.format === "int32" || s.type === "integer") {
    if (!range.length && lines.length) lines.push("");
    lines.push("Integer.");
  }
  if (s.default !== undefined) lines.push(`@default ${num(lit(roundDefault(s.default)))}`);
  if (!lines.length) return "";
  const body = lines.map((l) => `${pad} *${l ? " " + l.replace(/\*\//g, "*\\/") : ""}`).join("\n");
  return `${pad}/**\n${body}\n${pad} */\n`;
}
// Defaults come from f32 fields (0.10000000149011612); show them as written.
function roundDefault(v) {
  if (typeof v === "number") return Number.isInteger(v) ? v : Number(Math.fround(v).toPrecision(7));
  if (Array.isArray(v)) return v.map(roundDefault);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundDefault(x)]));
  return v;
}
const num = (s) => s.replace(/,/g, ", ").replace(/:/g, ": ");

const isNull = (s) => s && s.type === "null";

/** The single key of an externally tagged variant (`{"sphere": {...}}`), if it is one. */
function tagOf(s) {
  if (!s || s.type !== "object" || !s.properties) return null;
  const keys = Object.keys(s.properties);
  return keys.length === 1 && s.required?.length === 1 && s.required[0] === keys[0] ? keys[0] : null;
}

function ts(s, pad) {
  // Free-form JSON (patch values, prefab templates): `unknown` so typed
  // objects such as `Node` can be passed in.
  if (s === true) return "unknown";
  if (s === false) return "never";
  if (s.$ref) return s.$ref.split("/").pop();
  if (s.const !== undefined) return lit(s.const);
  if (s.enum) return s.enum.map(lit).join(" | ");
  const variants = s.oneOf ?? s.anyOf;
  if (variants) return union(variants, pad);
  if (Array.isArray(s.type)) {
    const rest = s.type.filter((t) => t !== "null");
    const t = ts({ ...s, type: rest.length === 1 ? rest[0] : rest }, pad);
    return s.type.includes("null") ? `${t} | null` : t;
  }
  switch (s.type) {
    case "string":
      return s.pattern?.startsWith("^#") ? "`#${string}`" : "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      return array(s, pad);
    case "object":
      return object(s, pad);
    default:
      return "unknown";
  }
}

function array(s, pad) {
  const item = s.items === undefined ? "unknown" : ts(s.items, pad);
  if (s.minItems !== undefined && s.minItems === s.maxItems && s.minItems <= 4) {
    if (item === "number" && s.minItems >= 2) return `Vec${s.minItems}`;
    return `[${Array(s.minItems).fill(item).join(", ")}]`;
  }
  return /^[\w`${}#]+$/.test(item) ? `${item}[]` : `Array<${item}>`;
}

function object(s, pad, never = []) {
  const props = s.properties ?? {};
  const keys = Object.keys(props);
  const ap = s.additionalProperties;
  if (!keys.length) {
    if (ap && ap !== true) return `{ [id: string]: ${ts(ap, pad)} }`;
    if (ap === false) return "Record<string, never>";
    return "{ [key: string]: unknown }";
  }
  const inner = pad + "  ";
  const req = new Set(s.required ?? []);
  let body = keys
    .sort()
    .map((k) => {
      const p = props[k];
      return `${doc(p, inner)}${inner}${ident(k)}${req.has(k) ? "" : "?"}: ${ts(p, inner)};`;
    })
    .join("\n");
  for (const k of never) body += `\n${inner}${ident(k)}?: never;`;
  return `{\n${body}\n${pad}}`;
}

function union(variants, pad) {
  const nonNull = variants.filter((v) => !isNull(v));
  const nullable = nonNull.length !== variants.length;
  const tags = nonNull.map(tagOf).filter(Boolean);
  const parts = nonNull.map((v) => {
    const tag = tagOf(v);
    if (tag) {
      // Exclusive variants: `{ sphere, box }` is a compile error, not a
      // silently accepted union member.
      const others = tags.filter((t) => t !== tag);
      const withDoc = { ...v, properties: { [tag]: { ...v.properties[tag], description: v.description ?? v.properties[tag].description } } };
      return object(withDoc, pad, others);
    }
    return ts(v, pad);
  });
  const t = [...new Set(parts)].join(" | ");
  return nullable ? `${t} | null` : t;
}

/** Docs for string literal variants, which TypeScript can't attach to union members. */
function literalDocs(s) {
  const variants = s.oneOf ?? s.anyOf ?? [];
  return variants.filter((v) => v.const !== undefined && v.description).map((v) => `- \`${lit(v.const)}\`: ${v.description.replace(/\n/g, " ")}`);
}

function declare(name, s) {
  const extra = literalDocs(s);
  const d = doc(s, "", extra.length ? (s.description ? ["", ...extra] : extra) : []);
  if (s.type === "object" && s.properties && !s.oneOf && !s.anyOf) return `${d}export interface ${name} ${object(s, "")}\n`;
  return `${d}export type ${name} = ${ts(s, "")};\n`;
}

let text = `// Generated by scripts/gen-types.mjs from schema/*.schema.json, which is
// generated from the Rust spec (crates/motion-sdk-spec, crates/motion-sdk-verify). Do not edit: run
// \`npm run gen:types\` after \`UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema\`.
/* eslint-disable */

/** Any JSON value. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
/** \`[x, y]\`. */
export type Vec2 = [number, number];
/** \`[x, y, z]\`. */
export type Vec3 = [number, number, number];
/** \`[x, y, z, w]\` (or \`[x1, y1, x2, y2]\`). */
export type Vec4 = [number, number, number, number];

`;
const seen = new Map();
for (const [title, s] of schemas) {
  const { $defs = {}, $id, $schema, title: _t, ...rootSchema } = s;
  text += declare(title, rootSchema) + "\n";
  for (const name of Object.keys($defs).sort()) {
    const decl = declare(name, $defs[name]);
    if (seen.has(name)) {
      if (seen.get(name) !== decl) throw new Error(`conflicting definitions of ${name}`);
      continue;
    }
    seen.set(name, decl);
    text += decl + "\n";
  }
}
text = text.trimEnd() + "\n";

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {}
  if (current !== text) {
    console.error(`${out} is stale: run \`npm run gen:types\` and commit the result.`);
    process.exit(1);
  }
  console.log("generated types are up to date");
} else {
  writeFileSync(out, text);
  console.log(`wrote ${out} (${text.split("\n").length} lines)`);
}

#!/usr/bin/env node
// Write packages/scene/llms.txt, the agent reference for @motion-sdk/scene.
//
//   node scripts/gen-llms.mjs [--check]
//
// The guide comes from scripts/llms-scene.md. The API index after it lists every
// runtime export of the package entry points, following re-exports to the
// declaration for its signature and the first sentence of its doc comment.
// `--check` fails if the file is out of date. Tests in packages/scene check
// every export is listed; crates/motion-sdk-spec/tests/agent_reference.rs checks
// the constraints block against the validator.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const pkg = path.join(root, "packages/scene");
export const OUT = path.join(pkg, "llms.txt");

export const ENTRIES = [
  { spec: "@motion-sdk/scene", file: "src/index.ts" },
  { spec: "@motion-sdk/scene/model", file: "src/model/index.ts" },
  { spec: "@motion-sdk/scene/kits", file: "src/kits/index.ts" },
];

const sources = new Map();
const source = (file) => {
  if (!sources.has(file)) sources.set(file, readFileSync(file, "utf8"));
  return sources.get(file);
};
const near = (from, rel) => path.resolve(path.dirname(from), rel);
const names = (list) =>
  list
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("type "))
    .map((s) => {
      const [orig, alias] = s.split(/\s+as\s+/);
      return { orig: orig.trim(), name: (alias ?? orig).trim() };
    });

/** The declaration of export `name` in `file`, following `export { } from` and `export * from`. */
function resolve(file, name, seen = new Set()) {
  const key = `${file}#${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const src = source(file);
  const decl = new RegExp(`^export (?:async )?(function|const|let|class) ${name}\\b`, "m").exec(src);
  if (decl) return { file, src, at: decl.index, kind: decl[1] };
  for (const m of src.matchAll(/^export \{([^}]*)\} from "([^"]+)";/gm)) {
    const hit = names(m[1]).find((n) => n.name === name);
    if (hit) return resolve(near(file, m[2]), hit.orig, seen);
  }
  for (const m of src.matchAll(/^export \* from "([^"]+)";/gm)) {
    const found = resolve(near(file, m[1]), name, seen);
    if (found) return found;
  }
  return null;
}

/** First sentence of the doc comment right before `at`. */
function summary(src, at) {
  const before = src.slice(0, at).trimEnd();
  if (!before.endsWith("*/")) return "";
  const start = before.lastIndexOf("/**");
  if (start < 0) return "";
  const text = before
    .slice(start + 3, -2)
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, ""))
    .filter((l) => !l.startsWith("@"))
    .join(" ")
    .replace(/\{@link\s+([^}\s|]+)[^}]*\}/g, "`$1`")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // The first `.` or `:` that ends a sentence: outside code spans and brackets, not in "e.g.".
  let code = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "`") code = !code;
    if (code) continue;
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth > 0) depth--;
    else if ((c === "." || c === ":") && depth === 0 && /^(\s|$)/.test(text.slice(i + 1, i + 2)) && !/\b(e\.g|i\.e)$/.test(text.slice(0, i))) {
      return c === ":" ? `${text.slice(0, i)}.` : text.slice(0, i + 1);
    }
  }
  return text;
}

/** Text of a balanced bracket run starting at `i` (which holds the opener). */
function balanced(src, i) {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && src[j - 1] !== "=")) depth--;
    if (depth === 0) return src.slice(i, j + 1);
  }
  return src.slice(i);
}

const tidy = (s) =>
  s
    .replace(/\s+/g, " ")
    .replace(/([([{<]) /g, "$1")
    .replace(/,? ([)\]>}])/g, "$1")
    .trim();

/** A one-line signature for the declaration. */
function signature(d, name) {
  const { src, at, kind } = d;
  const head = src.slice(at, src.indexOf("\n", at));
  if (kind === "class") return `class ${name}`;
  if (kind === "function") {
    let i = src.indexOf(name, at) + name.length;
    let generics = "";
    if (src[i] === "<") {
      generics = balanced(src, i);
      i += generics.length;
    }
    const params = balanced(src, i);
    i += params.length;
    let ret = "";
    if (src[i] === ":") {
      // The return type runs to the body's `{`: one that follows a complete type, not a `:` or `|`.
      let j = i + 1;
      let depth = 0;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === "`") {
          j = src.indexOf("`", j + 1);
          continue;
        }
        if (c === "{" && depth === 0 && /[\w)\]>}`]\s*$/.test(src.slice(i + 1, j)) && src.slice(i + 1, j).trim()) break;
        if ("([{<".includes(c)) depth++;
        else if (")]}".includes(c) || (c === ">" && src[j - 1] !== "=")) depth--;
      }
      ret = src.slice(i, j);
    }
    return tidy(`${name}${generics}${params}${ret}`);
  }
  // const / let
  const typed = new RegExp(`^export (?:const|let) ${name}\\s*:\\s*([^=]+)=`).exec(head);
  if (typed) return tidy(`${name}: ${typed[1]}`);
  const eq = src.indexOf("=", at) + 1;
  const rest = src.slice(eq).trimStart();
  if (rest.startsWith("(") || rest.startsWith("<")) {
    const params = balanced(rest, rest.indexOf("("));
    return tidy(`${name}${params}`);
  }
  if (rest.startsWith("{")) {
    const body = balanced(rest, 0);
    const keys = [...body.matchAll(/^ {2}(?:async )?([A-Za-z_$][\w$]*)\s*[:(<]/gm)].map((m) => m[1]);
    return `${name}: { ${keys.join(", ")} }`;
  }
  return name;
}

export async function render() {
  const guide = readFileSync(path.join(root, "scripts/llms-scene.md"), "utf8").trimEnd();
  const out = [guide, ""];
  for (const { spec, file } of ENTRIES) {
    const full = path.join(pkg, file);
    const mod = await import(pathToFileURL(full).href);
    out.push(`### ${spec}`, "");
    for (const name of Object.keys(mod).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }) || a.localeCompare(b))) {
      const d = resolve(full, name);
      if (!d) throw new Error(`${spec}: cannot find the declaration of ${name}`);
      const doc = summary(d.src, d.at);
      out.push(`- \`${signature(d, name)}\`${doc ? `: ${doc}` : ""}`);
    }
    out.push("");
  }
  return out.join("\n");
}

if (import.meta.main) {
  const text = await render();
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT) || readFileSync(OUT, "utf8") !== text) {
      console.error("packages/scene/llms.txt is out of date: run npm run gen:llms");
      process.exit(1);
    }
  } else {
    writeFileSync(OUT, text);
    console.log(`wrote ${path.relative(root, OUT)} (${text.length} bytes)`);
  }
}

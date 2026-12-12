// Every committed scene (examples/, the benchmarks and the ```json blocks in
// the focused skills/motion-sdk-* and plugin skills) must type-check as `Scene`: the generated
// types may not reject anything the engine accepts. The verify benchmark's
// checks.json files must type-check as `Checks`, its *.trace.json files as
// `TraceData`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const index = join(root, "packages/scene/src/index.ts");

function walk(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return walk(p, ext);
    return p.endsWith(ext) ? [p] : [];
  });
}

// The skill folders: `skills/` and each plugin's skills folder (packages/plugin-NAME/skills).
const skillRoots = [
  join(root, "skills"),
  ...readdirSync(join(root, "packages"))
    .filter((d) => d.startsWith("plugin-"))
    .map((d) => join(root, "packages", d, "skills"))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory()),
];

/** Focused skills: every `motion-sdk-*` folder under a skill root. */
const focused = () => skillRoots.flatMap((r) => walk(r, ".md").filter((f) => relative(r, f).startsWith("motion-sdk-")));

/** ```ts blocks in the skills: complete modules that must compile. */
function snippets(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of skillRoots.flatMap((r) => walk(r, ".md"))) {
    let i = 0;
    for (const m of readFileSync(f, "utf8").matchAll(/```ts\n([\s\S]*?)```/g)) out.set(`${relative(root, f)}#ts${i++}`, m[1]);
  }
  return out;
}

function scenes(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of walk(join(root, "examples"), ".json").filter((f) => !f.endsWith("tsconfig.json"))) out.set(relative(root, f), readFileSync(f, "utf8"));
  for (const f of focused()) {
    const md = readFileSync(f, "utf8");
    let i = 0;
    for (const m of md.matchAll(/```json\n([\s\S]*?)```/g)) out.set(`${relative(root, f)}#${i++}`, m[1]);
  }
  return out;
}

function typecheck(files: Map<string, string>): string[] {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    types: ["node"],
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  host.readFile = (f) => files.get(f) ?? read(f);
  host.fileExists = ((exists) => (f: string) => files.has(f) || exists(f))(host.fileExists);
  const getSource = host.getSourceFile;
  host.getSourceFile = (f, lang, ...rest) =>
    files.has(f) ? ts.createSourceFile(f, files.get(f)!, lang) : getSource(f, lang, ...rest);
  const program = ts.createProgram([...files.keys()], options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file ? `${relative(root, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}` : "";
    return `${where} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`;
  });
}

const virtual = (name: string) => join(root, ".scene-types", name.replace(/[^\w]/g, "_") + ".ts");

test("committed scenes type-check as Scene", () => {
  const files = new Map<string, string>();
  for (const [name, json] of scenes()) {
    if (name.endsWith("tasks.json") || name.endsWith(".phones.json")) continue;
    // Generator side files: sound cue times and image prompts, not scenes.
    if (name.endsWith("cues.json") || name.endsWith("prompts.json")) continue;
    // The verify benchmark's checks documents type-check as `Checks`, and
    // the custom-check traces as `TraceData`.
    const type = name.endsWith("checks.json") ? "Checks" : name.endsWith(".trace.json") ? "TraceData" : "Scene";
    files.set(virtual(name), `import type { ${type} } from ${JSON.stringify(index)};\nexport const scene = (${json}) satisfies ${type};\n`);
  }
  assert.ok(files.size >= 13, `found only ${files.size} scenes`);
  assert.deepEqual(typecheck(files), []);
});

test("TypeScript snippets in the skills compile", () => {
  const files = new Map<string, string>();
  for (const [name, code] of snippets()) files.set(virtual(name), code);
  assert.ok(files.size >= 2, `found only ${files.size} snippets`);
  assert.deepEqual(typecheck(files), []);
});

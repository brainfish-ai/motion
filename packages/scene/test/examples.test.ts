// Every committed scene (examples/, the benchmarks and the ```json blocks in
// the focused skills/motion-sdk-*) must type-check as `Scene`: the generated
// types may not reject anything the engine accepts.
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

function scenes(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of walk(join(root, "examples"), ".json").filter((f) => !f.endsWith("tsconfig.json"))) out.set(relative(root, f), readFileSync(f, "utf8"));
  for (const f of walk(join(root, "skills"), ".md").filter((f) => relative(join(root, "skills"), f).startsWith("motion-sdk-"))) {
    const md = readFileSync(f, "utf8");
    let i = 0;
    for (const m of md.matchAll(/```json\n([\s\S]*?)```/g)) out.set(`${relative(root, f)}#${i++}`, m[1]);
  }
  return out;
}

test("committed scenes type-check as Scene", () => {
  const files = new Map<string, string>();
  for (const [name, json] of scenes()) {
    const file = join(root, ".scene-types", name.replace(/[^\w]/g, "_") + ".ts");
    files.set(file, `import type { Scene } from ${JSON.stringify(index)};\nexport const scene = (${json}) satisfies Scene;\n`);
  }
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  host.readFile = (f) => files.get(f) ?? read(f);
  host.fileExists = ((exists) => (f: string) => files.has(f) || exists(f))(host.fileExists);
  const getSource = host.getSourceFile;
  host.getSourceFile = (f, lang, ...rest) =>
    files.has(f) ? ts.createSourceFile(f, files.get(f)!, lang) : getSource(f, lang, ...rest);
  const program = ts.createProgram([...files.keys()], options, host);
  const errors = ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file ? `${relative(root, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}` : "";
    return `${where} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`;
  });
  assert.ok(files.size >= 13, `found only ${files.size} scenes`);
  assert.deepEqual(errors, []);
});

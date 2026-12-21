// packages/scene/llms.txt, the agent reference, is generated, lists every runtime export, and its
// hand-written parts agree with the types. crates/motion-sdk-spec/tests/agent_reference.rs checks
// its constraints block against the validator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const root = path.resolve(pkg, "../..");
const llms = readFileSync(path.join(pkg, "llms.txt"), "utf8");
const ENTRIES: Record<string, string> = {
  "@motion-sdk/scene": "src/index.ts",
  "@motion-sdk/scene/model": "src/model/index.ts",
  "@motion-sdk/scene/kits": "src/kits/index.ts",
};

/** Members of `export type name = "a" | "b" ...` in a source file. */
const union = (file: string, name: string): string[] => {
  const m = new RegExp(`export type ${name} = ([^;{]+);`).exec(readFileSync(path.join(pkg, file), "utf8"));
  assert.ok(m, `${name} in ${file}`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
};
/** The guide line starting with `prefix`. */
const line = (prefix: string): string => {
  const l = llms.split("\n").find((s) => s.startsWith(prefix));
  assert.ok(l, `llms.txt has a line starting ${prefix}`);
  return l;
};
const listsAll = (text: string, values: string[], what: string) => {
  for (const v of values) assert.ok(text.includes(`\`${v}\``) || text.includes(`"${v}"`), `${what}: \`${v}\` is missing`);
};

test("llms.txt is up to date with scripts/llms-scene.md and the source", () => {
  execFileSync(process.execPath, [path.join(root, "scripts/gen-llms.mjs"), "--check"], { stdio: "pipe" });
});

test("llms.txt lists every runtime export under its entry point", async () => {
  const api = llms.slice(llms.indexOf("\n## API\n"));
  const sections = api.split("\n### ").slice(1);
  assert.deepEqual(
    sections.map((s) => s.split("\n")[0]),
    Object.keys(ENTRIES),
  );
  for (const section of sections) {
    const spec = section.split("\n")[0];
    const mod = await import(pathToFileURL(path.join(pkg, ENTRIES[spec])).href);
    const listed = [...section.matchAll(/^- `(?:class )?([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
    assert.deepEqual([...listed].sort(), Object.keys(mod).sort(), spec);
  }
});

test("the guide's lists match the types", () => {
  listsAll(line("- `font`:"), union("src/generated.ts", "Font"), "fonts");
  listsAll(line("- `align`:"), union("src/generated.ts", "TextAlign"), "text align");
  listsAll(line("- `animate_in:"), union("src/generated.ts", "TextAnimationPreset"), "text entrances");
  listsAll(line("- A node's `material`"), union("src/generated.ts", "MaterialPreset"), "material presets");
  listsAll(line("  - `kind` is"), union("src/model/texture.ts", "DetailKind"), "detail kinds");
  listsAll(line("- `tone`:"), union("src/kits/studio.ts", "StudioTone"), "studio tones");
  const curves = union("src/generated.ts", "ToneMapping");
  listsAll(line("Every build accepts") + line("| `tone_mapping:"), curves, "tone mapping curves");
});

test("the guide's code runs against the package", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "llms-"));
  try {
    const blocks = [...llms.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
    assert.ok(blocks.length >= 2);
    for (const [i, code] of blocks.entries()) {
      const local = code.replace(/from "(@motion-sdk\/scene(?:\/\w+)?)"/g, (_, spec: string) => {
        assert.ok(spec in ENTRIES, `${spec} is an entry point`);
        return `from ${JSON.stringify(pathToFileURL(path.join(pkg, ENTRIES[spec])).href)}`;
      });
      const file = path.join(dir, `block${i}.ts`);
      writeFileSync(file, local);
      const mod = await import(pathToFileURL(file).href);
      if (mod.default) {
        const scene = JSON.parse(JSON.stringify(mod.default));
        assert.equal(scene.post.tone_mapping, "agx");
        assert.ok(scene.nodes.studio_cyclorama && scene.nodes.bottle);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

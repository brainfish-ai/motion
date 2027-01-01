// Joins a project's scene scripts into one TypeScript module for export: package imports are
// hoisted and merged, imports between the scripts are dropped, and one `export default` remains.

import { modifierFields } from "./modifiers";
import { checkSyntax, codeMask } from "./script";
import type { SceneDocument } from "./types";

interface Clause {
  typeOnly: boolean;
  default?: string;
  namespace?: string;
  /** `[exported, local, typeOnly]` */
  named: [string, string, boolean][];
}

interface Link {
  from: string;
  kind: "import" | "reexport";
  clause: Clause;
  start: number;
  end: number;
}

interface File {
  name: string;
  source: string;
  links: Link[];
}

const STATEMENT =
  /^[ \t]*(?:(import)\b\s*(?:(type)\s+(?!from\b))?(?:([^"';]*?)\s*\bfrom\s*)?|(export)\s+(?:(type)\s+)?(\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)(["'])([^"'\n]+)\7[ \t]*;?[ \t]*(?:\n|$)/gm;

function parseClause(text: string, typeOnly: boolean): Clause {
  const clause: Clause = { typeOnly, named: [] };
  const braces = /\{([^}]*)\}/.exec(text);
  for (const spec of braces?.[1].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").split(",") ?? []) {
    const found = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(spec);
    if (found) clause.named.push([found[2], found[3] ?? found[2], !!found[1] || typeOnly]);
  }
  const rest = text.replace(/\{[^}]*\}/, "");
  clause.namespace = /\*\s*as\s+([\w$]+)/.exec(rest)?.[1];
  clause.default = /^\s*([A-Za-z_$][\w$]*)/.exec(rest)?.[1];
  return clause;
}

function links(source: string): Link[] {
  const { mask } = codeMask(source);
  return [...source.matchAll(STATEMENT)]
    .filter((m) => mask[m.index + m[0].search(/\S/)])
    .map((m) => ({
      from: m[8],
      kind: m[1] ? "import" : "reexport",
      clause: parseClause(m[1] ? (m[3] ?? "") : m[6], !!(m[2] || m[5])),
      start: m.index,
      end: m.index + m[0].length,
    }));
}

const isLocal = (from: string) => from.startsWith("./") || from.startsWith("../");

function resolve(files: File[], from: string, importer: string): File {
  const wanted = from.replace(/^(\.\.?\/)+/, "");
  const found = files.find((f) => f.name === wanted || f.name === `${wanted}.ts`);
  if (!found) throw new Error(`${importer} imports ${from}, which is not one of the project's scripts`);
  return found;
}

/** Dependencies first, otherwise in the project's own order. */
function ordered(files: File[]): File[] {
  const done = new Set<File>();
  const out: File[] = [];
  const visit = (file: File) => {
    if (done.has(file)) return;
    done.add(file);
    for (const link of file.links) if (isLocal(link.from)) visit(resolve(files, link.from, file.name));
    out.push(file);
  };
  files.forEach(visit);
  return out;
}

function defaultExport(source: string): { start: number; end: number } | null {
  const { mask } = codeMask(source);
  const found = [...source.matchAll(/\bexport\s+default\s+/g)].find((m) => mask[m.index]);
  return found ? { start: found.index, end: found.index + found[0].length } : null;
}

/** Names declared at the top level of a module body. */
function declarations(source: string): string[] {
  const { mask } = codeMask(source);
  const depth: number[] = [];
  let level = 0;
  for (let i = 0; i < source.length; i++) {
    depth.push(level);
    if (!mask[i]) continue;
    if ("{([".includes(source[i])) level++;
    else if ("})]".includes(source[i])) level--;
  }
  const pattern = /\b(?:const|let|var|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  return [...source.matchAll(pattern)].filter((m) => mask[m.index] && depth[m.index] === 0).map((m) => m[1]);
}

const camel = (file: string) =>
  file.replace(/\.ts$/, "").replace(/[^A-Za-z0-9]+(\w)?/g, (_, c: string | undefined) => c?.toUpperCase() ?? "");

interface Package {
  sideEffect: boolean;
  defaults: Set<string>;
  namespaces: Set<string>;
  /** Local name to `[exported, typeOnly]`. */
  named: Map<string, [string, boolean]>;
}

function importLines(packages: Map<string, Package>): string[] {
  const lines: string[] = [];
  for (const [from, p] of packages) {
    for (const name of p.namespaces) lines.push(`import * as ${name} from "${from}";`);
    for (const name of p.defaults) lines.push(`import ${name} from "${from}";`);
    const specs = [...p.named].map(
      ([local, [exported, typeOnly]]) =>
        `${typeOnly ? "type " : ""}${exported}${local === exported ? "" : ` as ${local}`}`,
    );
    if (specs.length) {
      const line = `import { ${specs.join(", ")} } from "${from}";`;
      lines.push(line.length <= 100 ? line : `import {\n  ${specs.join(",\n  ")},\n} from "${from}";`);
    }
    if (p.sideEffect && !specs.length && !p.defaults.size && !p.namespaces.size) lines.push(`import "${from}";`);
  }
  return lines;
}

function literal(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
  if (value && typeof value === "object") {
    const fields = Object.entries(value).map(
      ([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${literal(v)}`,
    );
    return fields.length ? `{ ${fields.join(", ")} }` : "{}";
  }
  return JSON.stringify(value);
}

/** The values on screen, so edits with no literal in any script still travel with the export. */
function state(doc: SceneDocument): string {
  const section = (name: string, rows: [string, unknown][]) =>
    `  ${name}: {\n${rows.map(([k, v]) => `    ${literal({ [k]: v }).slice(2, -2)},`).join("\n")}\n  },`;
  const objects = doc.objects
    .filter((o) => o.kind !== "root" && o.kind !== "group")
    .map((o): [string, unknown] => [
      o.name,
      {
        ...o.transform,
        visible: o.visible,
        ...(o.light && { intensity: o.light.intensity, kelvin: o.light.kelvin }),
        ...(o.camera && { focalMm: o.camera.focal_mm, aperture: o.camera.aperture, iso: o.camera.iso }),
        ...(o.modifiers?.length && { modifiers: o.modifiers.map((m) => modifierFields(m)) }),
      },
    ]);
  const materials = doc.materials.map((m): [string, unknown] => [
    m.id,
    {
      baseColor: m.base_color,
      metallic: m.metallic,
      roughness: m.roughness,
      anisotropy: m.anisotropy,
      ...(m.bump != null && { bump: m.bump }),
    },
  ]);
  const post = { ao: doc.post.ao, aoEnabled: doc.post.ao_enabled, exposureEv: doc.post.exposure_ev };
  return [
    "// ===== values at export =====",
    "// The scene as it stood when exported, including edits that have no line of their own above.",
    "export const sceneState = {",
    section("objects", objects),
    section("materials", materials),
    `  post: ${literal(post)},`,
    "} as const;",
  ].join("\n");
}

export function sceneBundle(doc: SceneDocument): string {
  for (const script of doc.scripts) {
    const [problem] = checkSyntax(script.name, script.source);
    if (problem) throw new Error(`Fix ${problem.file} line ${problem.line} before exporting: ${problem.message}`);
  }
  const files = ordered(doc.scripts.map((s) => ({ name: s.name, source: s.source, links: links(s.source) })));

  const imported = new Set<File>();
  /** The names other scripts give each script's default export. */
  const defaultNames = new Map<File, string[]>();
  for (const file of files) {
    for (const link of file.links) {
      if (!isLocal(link.from)) continue;
      const target = resolve(files, link.from, file.name);
      imported.add(target);
      if (link.clause.namespace) {
        throw new Error(`${file.name} uses \`import * as\` on ${link.from}; import the names it needs instead`);
      }
      const asDefault = [
        ...(link.clause.default ? [link.clause.default] : []),
        ...link.clause.named.filter(([exported]) => exported === "default").map(([, local]) => local),
      ];
      if (asDefault.length) defaultNames.set(target, [...(defaultNames.get(target) ?? []), ...asDefault]);
    }
  }
  const withDefault = files.filter((f) => defaultExport(f.source));
  const entry = withDefault.findLast((f) => !imported.has(f)) ?? withDefault.at(-1);

  const packages = new Map<string, Package>();
  const owners = new Map<string, string>([["sceneState", "the export"]]);
  const claim = (name: string, owner: string) => {
    const held = owners.get(name);
    if (held) throw new Error(`\`${name}\` is declared in both ${held} and ${owner}; rename one before exporting`);
    owners.set(name, owner);
  };
  const imports = new Map<string, string>();
  const claimImport = (local: string, source: string) => {
    const held = imports.get(local);
    if (held === undefined) claim(local, source);
    else if (held !== source) throw new Error(`\`${local}\` is imported from two places; rename one before exporting`);
    imports.set(local, source);
  };

  const bodies = files.map((file) => {
    let body = "";
    let at = 0;
    const aliases: string[] = [];
    for (const link of file.links) {
      const { clause } = link;
      const local = isLocal(link.from);
      // A package re-export is valid anywhere in a module, so it stays where it is.
      if (!local && link.kind === "reexport") continue;
      body += file.source.slice(at, link.start);
      at = link.end;
      if (local) {
        for (const [exported, name, typeOnly] of clause.named) {
          if (exported === name || exported === "default") continue;
          const keyword = link.kind === "reexport" ? "export " : "";
          aliases.push(typeOnly ? `${keyword}type ${name} = ${exported};` : `${keyword}const ${name} = ${exported};`);
        }
        continue;
      }
      let p = packages.get(link.from);
      if (!p) {
        p = { sideEffect: false, defaults: new Set(), namespaces: new Set(), named: new Map() };
        packages.set(link.from, p);
      }
      if (clause.default) {
        claimImport(clause.default, `${link.from} default`);
        p.defaults.add(clause.default);
      }
      if (clause.namespace) {
        claimImport(clause.namespace, `${link.from} namespace`);
        p.namespaces.add(clause.namespace);
      }
      for (const [exported, name, typeOnly] of clause.named) {
        claimImport(name, `${link.from} ${exported}`);
        p.named.set(name, [exported, typeOnly && (p.named.get(name)?.[1] ?? true)]);
      }
      if (!clause.default && !clause.namespace && !clause.named.length) p.sideEffect = true;
    }
    body += file.source.slice(at);

    const exported = defaultExport(body);
    const [first, ...others] = [...new Set(defaultNames.get(file) ?? [])];
    if (exported && file !== entry) {
      const name = first ?? camel(file.name);
      body = `${body.slice(0, exported.start)}export const ${name} = ${body.slice(exported.end)}`;
    }
    if (first) aliases.push(...others.map((other) => `const ${other} = ${first};`));
    return { file, body, aliases };
  });

  const sections = bodies.map(({ file, body, aliases }) => {
    // Aliases follow their target, which an earlier section declares.
    const head = aliases.length ? `${aliases.join("\n")}\n\n` : "";
    const text = head + body.replace(/^\s*\n/, "").trimEnd();
    for (const name of declarations(text)) claim(name, file.name);
    return `// ===== ${file.name} =====\n${text}`;
  });

  return `${[importLines(packages).join("\n"), ...sections, state(doc)].filter(Boolean).join("\n\n")}\n`;
}

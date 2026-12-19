/**
 * Typecheck a scene written in TypeScript against `@motion-sdk/scene`,
 * entirely in memory: no files written, nothing executed. Imports of
 * `@motion-sdk/scene`, its subpaths (`/film`, `/kits`, `/model`, ...) and
 * `@motion-sdk/plugin-img2scene` resolve to the bundled sources.
 *
 * TypeScript 7 ships no compiler API, so this embeds TypeScript 6's through
 * Microsoft's side-by-side package.
 */
import ts from "@typescript/typescript6";
import type { Content } from "./content.ts";

export interface Diagnostic {
  line: number;
  column: number;
  code: number;
  category: "error" | "warning" | "suggestion" | "message";
  message: string;
}

export interface TypecheckResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  ms: number;
}

const ROOT = "/scene.ts";
const LIB_DIR = "/__lib__/";
const AMBIENT = LIB_DIR + "motion-ambient.d.ts";
// The few host globals scenes and the scene sources use (examples print their
// JSON when run directly), so checking doesn't need @types/node or the DOM lib.
const AMBIENT_TEXT = `
declare var console: { log(...data: unknown[]): void; error(...data: unknown[]): void; warn(...data: unknown[]): void; info(...data: unknown[]): void };
interface ImportMeta { readonly url: string; readonly main?: boolean; readonly dirname?: string; readonly filename?: string; resolve(specifier: string): string }
declare var process: { argv: string[]; env: Record<string, string | undefined>; stdout: { write(chunk: string): boolean }; exit(code?: number): never };
declare class URL { constructor(url: string | URL, base?: string | URL); href: string; pathname: string; protocol: string; toString(): string }
declare class TextEncoder { encode(input?: string): Uint8Array }
declare class TextDecoder { constructor(label?: string); decode(input?: ArrayBuffer | ArrayBufferView): string }
declare function atob(data: string): string;
declare function btoa(data: string): string;
`;

export function createTypechecker(content: Content) {
  const files = new Map<string, string>();
  for (const [name, text] of Object.entries(content.tsLib)) files.set(LIB_DIR + name, text);
  for (const [file, text] of Object.entries(content.vendor)) files.set(file, text);
  files.set(AMBIENT, AMBIENT_TEXT);
  const paths: Record<string, string[]> = {};
  for (const [spec, file] of Object.entries(content.modules)) paths[spec] = [file];
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts"],
    types: [],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    verbatimModuleSyntax: true,
    resolveJsonModule: false,
    paths,
  };
  // Library and vendor files parse once per process.
  const parsed = new Map<string, ts.SourceFile>();
  let oldProgram: ts.Program | undefined;

  return function typecheck(code: string, extra: Record<string, string> = {}): TypecheckResult {
    const t0 = Date.now();
    const user = new Map<string, string>([[ROOT, code]]);
    for (const [name, text] of Object.entries(extra)) user.set(new URL(name, "file:///").pathname, text);
    const host: ts.CompilerHost = {
      getSourceFile(fileName, languageVersion) {
        const own = user.get(fileName);
        if (own !== undefined) return ts.createSourceFile(fileName, own, languageVersion, true);
        const cached = parsed.get(fileName);
        if (cached) return cached;
        const text = files.get(fileName);
        if (text === undefined) return undefined;
        const sf = ts.createSourceFile(fileName, text, languageVersion, true);
        parsed.set(fileName, sf);
        return sf;
      },
      getDefaultLibFileName: () => LIB_DIR + "lib.es2022.d.ts",
      getDefaultLibLocation: () => LIB_DIR,
      writeFile: () => {},
      getCurrentDirectory: () => "/",
      getDirectories: () => [],
      fileExists: (f) => user.has(f) || files.has(f),
      readFile: (f) => user.get(f) ?? files.get(f),
      getCanonicalFileName: (f) => f,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
    };
    const program = ts.createProgram({ rootNames: [AMBIENT, ROOT], options, host, oldProgram });
    oldProgram = program;
    const sf = program.getSourceFile(ROOT)!;
    const all = [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)];
    const diagnostics = all.map((d): Diagnostic => {
      const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : { line: 0, character: 0 };
      return {
        line: pos.line + 1,
        column: pos.character + 1,
        code: d.code,
        category: (["warning", "error", "suggestion", "message"] as const)[d.category],
        message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
      };
    });
    return { ok: !diagnostics.some((d) => d.category === "error"), diagnostics, ms: Date.now() - t0 };
  };
}

export function formatDiagnostics(r: TypecheckResult): string {
  return r.diagnostics.map((d) => `scene.ts:${d.line}:${d.column} ${d.category} TS${d.code}: ${d.message}`).join("\n");
}

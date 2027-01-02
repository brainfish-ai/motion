// Runs a project's scripts as modules: each is transpiled on its own and can only
// import its sibling scripts and the libraries the host hands it.

import { transform } from "sucrase";
import type { SceneDocument } from "../engine/types";

export interface ScriptFile {
  name: string;
  source: string;
}

interface Module {
  exports: Record<string, unknown>;
}

export function loadScripts(scripts: ScriptFile[], main: string, libraries: Record<string, unknown>): unknown {
  const sources = new Map(scripts.map((s) => [s.name, s.source]));
  const loaded = new Map<string, Module>();

  const load = (name: string): Record<string, unknown> => {
    const found = loaded.get(name);
    if (found) return found.exports;
    const source = sources.get(name);
    if (source === undefined) throw new Error(`${name} is not one of the project's scripts`);
    let code: string;
    try {
      code = transform(source, { transforms: ["typescript", "imports"], filePath: name }).code;
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error transforming [^:]*:\s*/, "") : String(error);
      throw new Error(`${name}: ${message}`);
    }
    const module: Module = { exports: {} };
    loaded.set(name, module);
    const require = (from: string) => {
      if (from in libraries) return libraries[from];
      if (from.startsWith("./")) {
        const wanted = from.slice(2);
        return load(sources.has(wanted) ? wanted : `${wanted}.ts`);
      }
      throw new Error(`${name} imports ${from}, which a game cannot use`);
    };
    // The script's name is user text, so it stays out of the code that is evaluated.
    new Function("require", "module", "exports", `${code}\n//# sourceURL=studio-project/script-${loaded.size}.js`)(require, module, module.exports);
    return module.exports;
  };

  return load(main).default;
}

/** Whether the project is a game: its main script exports a `defineGame` definition. */
export function isGame(doc: Pick<SceneDocument, "scripts" | "main_script">): boolean {
  const main = doc.scripts.find((s) => s.name === doc.main_script);
  return !!main && /\bdefineGame\s*\(/.test(main.source);
}

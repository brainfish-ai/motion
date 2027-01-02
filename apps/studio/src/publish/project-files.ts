// The files of a published game that come from the project: the page, the
// compiled scene, the entities and the scripts as one module. The player
// (scripts/build-player.mjs) is the same for every game and loads them at run time.

import { transform } from "sucrase";
import type { SceneDocument } from "../engine/types";
import { entitiesOf } from "../play/entities";
import type { ScriptFile } from "../play/scripts";

export interface PlayerPage {
  entry: string;
  css: string[];
}

export interface ProjectFiles {
  "index.html": string;
  "scene.json": string;
  "game.js": string;
  "entities.json": string;
}

/**
 * The scripts as an ES module whose default export takes `require` (for the
 * packages a game may import) and returns the game definition. Nothing is
 * evaluated from a string, so the page works under a strict content policy.
 */
export function gameModule(scripts: ScriptFile[], main: string): string {
  const modules = scripts.map(({ name, source }) => {
    let code: string;
    try {
      code = transform(source, { transforms: ["typescript", "imports"], filePath: name }).code;
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error transforming [^:]*:\s*/, "") : String(error);
      throw new Error(`${name}: ${message}`);
    }
    return `[${JSON.stringify(name)}, (require, module, exports) => {\n${code}\n}],`;
  });
  return `export default function (packages) {
const modules = new Map([
${modules.join("\n")}
]);
const loaded = new Map();
const load = (name) => {
  const found = loaded.get(name);
  if (found) return found.exports;
  const run = modules.get(name);
  if (!run) throw new Error(name + " is not one of the project's scripts");
  const module = { exports: {} };
  loaded.set(name, module);
  const require = (from) => {
    if (!from.startsWith("./")) return packages(from);
    const wanted = from.slice(2);
    return load(modules.has(wanted) ? wanted : wanted + ".ts");
  };
  run(require, module, module.exports);
  return module.exports;
};
return load(${JSON.stringify(main)}).default;
}
`;
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function pageHtml(title: string, player: PlayerPage): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${escape(title)}</title>
    <link rel="icon" href="data:," />
${player.css.map((href) => `    <link rel="stylesheet" href="./${href}" />\n`).join("")}  </head>
  <body>
    <main><canvas id="stage"></canvas><div id="overlay"></div></main>
    <nav id="bar" aria-label="Game"></nav>
    <p id="status" role="status">Loading…</p>
    <script type="module" src="./${player.entry}"></script>
  </body>
</html>
`;
}

export function projectFiles(
  doc: Pick<SceneDocument, "name" | "scripts" | "main_script" | "objects">,
  scene: object,
  player: PlayerPage,
): ProjectFiles {
  return {
    "index.html": pageHtml(doc.name, player),
    "scene.json": JSON.stringify(scene),
    "game.js": gameModule(doc.scripts, doc.main_script),
    "entities.json": JSON.stringify(entitiesOf(doc)),
  };
}

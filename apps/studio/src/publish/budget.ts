// What a player downloads to start the game, against the 500 kB budget.

/** Mirrors the "studio game" target in the repository's size-budget.json. */
export const BUDGET_BYTES = 500_000;

export type Part = "engine" | "physics" | "kit" | "notices";

export interface PlayerFile {
  path: string;
  bytes: number;
  gzip: number;
  brotli: number;
  /** What fetches it: a WebGPU browser, only the WebGL 2 fallback, or neither. */
  group: "webgpu" | "webgl2" | "extra";
  part: Part;
}

export interface PlayerManifest {
  format: 1;
  entry: string;
  css: string[];
  notices: { path: string; packages: number; complete: boolean };
  files: PlayerFile[];
}

export interface BudgetPart {
  id: "engine" | "physics" | "kit" | "scene" | "scripts" | "page";
  label: string;
  bytes: number;
}

export interface Budget {
  parts: BudgetPart[];
  total: number;
  limit: number;
  over: number;
  /** Added only in browsers without WebGPU. */
  webgl2Extra: number;
}

/** `project` holds the gzip size of each of the project's files. */
export function budgetOf(manifest: PlayerManifest, project: Record<string, number>): Budget {
  const player = (part: Part) => manifest.files.filter((f) => f.group === "webgpu" && f.part === part).reduce((sum, f) => sum + f.brotli, 0);
  const size = (path: string) => project[path] ?? 0;
  const parts: BudgetPart[] = [
    { id: "engine", label: "Renderer", bytes: player("engine") },
    { id: "physics", label: "Live physics", bytes: player("physics") },
    { id: "kit", label: "Game kit and player", bytes: player("kit") },
    { id: "scene", label: "Scene", bytes: size("scene.json") },
    { id: "scripts", label: "Game scripts", bytes: size("game.js") },
    { id: "page", label: "Page and entities", bytes: size("index.html") + size("entities.json") },
  ];
  const total = parts.reduce((sum, p) => sum + p.bytes, 0);
  const webgl2Extra = manifest.files.filter((f) => f.group === "webgl2").reduce((sum, f) => sum + f.brotli, 0);
  return { parts, total, limit: BUDGET_BYTES, over: Math.max(0, total - BUDGET_BYTES), webgl2Extra };
}

export const kb = (bytes: number): string => `${(bytes / 1000).toFixed(bytes < 100_000 ? 1 : 0)} kB`;

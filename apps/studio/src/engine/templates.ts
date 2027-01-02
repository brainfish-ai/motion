// New projects start as a copy of the closest sample. Mirrors crates/studio-cmd/src/templates.rs.

import { loadSeed, type ProjectId } from "./seeds";
import type { Seed } from "./types";

export const GAME_TEMPLATES = ["street-tennis", "tower-siege", "kart-arena", "domino-puzzler"] as const;
export type GameTemplate = (typeof GAME_TEMPLATES)[number];

export type Template = GameTemplate | "empty" | "product" | "architecture" | "turntable" | "storybook";

export const TEMPLATE_LABELS: Record<Template, string> = {
  "street-tennis": "Street Tennis",
  "tower-siege": "Tower Siege",
  "kart-arena": "Kart Arena",
  "domino-puzzler": "Domino Puzzler",
  empty: "Empty Studio",
  product: "Product Cyclorama",
  architecture: "Architecture",
  turntable: "Turntable Rig",
  storybook: "Storybook 2D to 3D",
};

export function sampleFor(template: Template, prompt: string): ProjectId {
  const text = prompt.toLowerCase();
  const mentions = (...words: string[]) => words.some((w) => text.includes(w));
  const watch = mentions("watch", "chrono", "timepiece");
  const speaker = mentions("speaker", "audio", "acoustic");
  switch (template) {
    case "street-tennis":
    case "tower-siege":
    case "kart-arena":
    case "domino-puzzler":
      return template;
    case "empty":
      return "empty-studio";
    case "architecture":
      return "pavilion-courtyard";
    case "storybook":
      return "storybook-kingdom";
    case "turntable":
      return watch ? "chrono-studio-v2" : "rams-speaker-01";
    case "product":
      return watch ? "chrono-studio-v2" : speaker ? "rams-speaker-01" : "architectural-desk-lamp";
  }
}

export const SLUG_LIMIT = 48;

/** A safe folder name. A dot survives only between digits, so versions read `v2.1` and `..` cannot occur. */
export function slug(name: string): string {
  const out = name
    .toLowerCase()
    .replace(/(?<![0-9])\.|\.(?![0-9])/g, "-")
    .replace(/[^a-z0-9.]+|-{2,}/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, SLUG_LIMIT)
    .replace(/[-.]+$/, "");
  return out || "untitled-studio";
}

const FILLER = new Set(
  "a an the of for with and on in to me my some create make build design start new set move change scene model animation".split(" "),
);

/** A short project name taken from the prompt, or the template name. */
export function nameFrom(prompt: string, template: Template): string {
  const words = prompt
    .split(/(?:[^A-Za-z0-9.]|(?<![0-9])\.|\.(?![0-9]))+/)
    .filter((w) => w && !/^[\d.]+$/.test(w) && !FILLER.has(w.toLowerCase()))
    .map((w) => w.slice(0, 24))
    .slice(0, 3);
  if (words.length === 0) return TEMPLATE_LABELS[template];
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

export function fromTemplate(template: Template, prompt: string, name: string): Seed {
  const seed = loadSeed(sampleFor(template, prompt))!;
  seed.document.id = slug(name);
  seed.document.name = name;
  seed.document.template = (GAME_TEMPLATES as readonly string[]).includes(template) ? "game" : template;
  seed.document.updated = "now";
  seed.branch = "main";
  seed.main_branch_script = null;
  seed.turns = [];
  seed.threads = [{ id: "thread_main", title: name }];
  return seed;
}

// Sample projects, imported from the same files the Rust crates embed.

import chronoScript from "../../crates/studio-db/seeds/chrono/chrono.scene.ts?raw";
import chrono from "../../crates/studio-db/seeds/chrono/project.json";
import lampMainScript from "../../crates/studio-db/seeds/desk-lamp/lamp.scene.main.ts?raw";
import lampScript from "../../crates/studio-db/seeds/desk-lamp/lamp.scene.ts?raw";
import materialsScript from "../../crates/studio-db/seeds/desk-lamp/materials.ts?raw";
import lamp from "../../crates/studio-db/seeds/desk-lamp/project.json";
import studioScript from "../../crates/studio-db/seeds/desk-lamp/studio.ts?raw";
import emptyScript from "../../crates/studio-db/seeds/empty/empty.scene.ts?raw";
import empty from "../../crates/studio-db/seeds/empty/project.json";
import pavilionScript from "../../crates/studio-db/seeds/pavilion/pavilion.scene.ts?raw";
import pavilion from "../../crates/studio-db/seeds/pavilion/project.json";
import speaker from "../../crates/studio-db/seeds/speaker/project.json";
import speakerScript from "../../crates/studio-db/seeds/speaker/speaker.scene.ts?raw";
import storybook from "../../crates/studio-db/seeds/storybook/project.json";
import storybookLanterns from "../../crates/studio-db/seeds/storybook/storybook.lanterns.ts?raw";
import storybookPalette from "../../crates/studio-db/seeds/storybook/storybook.palette.ts?raw";
import storybookScript from "../../crates/studio-db/seeds/storybook/storybook.scene.ts?raw";
import tennisGame from "../../crates/studio-db/seeds/street-tennis/game.ts?raw";
import tennisConfig from "../../crates/studio-db/seeds/street-tennis/config.ts?raw";
import tennisPhysics from "../../crates/studio-db/seeds/street-tennis/physics.ts?raw";
import tennisCharacters from "../../crates/studio-db/seeds/street-tennis/characters.ts?raw";
import tennisAi from "../../crates/studio-db/seeds/street-tennis/ai.ts?raw";
import tennisCourt from "../../crates/studio-db/seeds/street-tennis/court.ts?raw";
import tennisRules from "../../crates/studio-db/seeds/street-tennis/rules.ts?raw";
import tennisUi from "../../crates/studio-db/seeds/street-tennis/ui.ts?raw";
import tennis from "../../crates/studio-db/seeds/street-tennis/project.json";
import wayfarer from "../../crates/studio-db/seeds/wayfarer/project.json";
import wayfarerPalette from "../../crates/studio-db/seeds/wayfarer/wayfarer.palette.ts?raw";
import wayfarerScript from "../../crates/studio-db/seeds/wayfarer/wayfarer.scene.ts?raw";
import towerGame from "../../crates/studio-db/seeds/tower-siege/game.ts?raw";
import towerConfig from "../../crates/studio-db/seeds/tower-siege/config.ts?raw";
import towerDomain from "../../crates/studio-db/seeds/tower-siege/siege.ts?raw";
import towerUi from "../../crates/studio-db/seeds/tower-siege/ui.ts?raw";
import tower from "../../crates/studio-db/seeds/tower-siege/project.json";
import kartGame from "../../crates/studio-db/seeds/kart-arena/game.ts?raw";
import kartConfig from "../../crates/studio-db/seeds/kart-arena/config.ts?raw";
import kartDomain from "../../crates/studio-db/seeds/kart-arena/track.ts?raw";
import kartUi from "../../crates/studio-db/seeds/kart-arena/ui.ts?raw";
import kart from "../../crates/studio-db/seeds/kart-arena/project.json";
import dominoGame from "../../crates/studio-db/seeds/domino-puzzler/game.ts?raw";
import dominoConfig from "../../crates/studio-db/seeds/domino-puzzler/config.ts?raw";
import dominoDomain from "../../crates/studio-db/seeds/domino-puzzler/puzzle.ts?raw";
import dominoUi from "../../crates/studio-db/seeds/domino-puzzler/ui.ts?raw";
import domino from "../../crates/studio-db/seeds/domino-puzzler/project.json";
import type { Seed } from "./types";

export const PROJECT_IDS = [
  "street-tennis",
  "tower-siege",
  "kart-arena",
  "domino-puzzler",
  "architectural-desk-lamp",
  "chrono-studio-v2",
  "rams-speaker-01",
  "pavilion-courtyard",
  "storybook-kingdom",
  "wayfarer-evolution",
  "empty-studio",
] as const;

export type ProjectId = (typeof PROJECT_IDS)[number];

const SEEDS: Record<ProjectId, { file: unknown; scripts: Record<string, string> }> = {
  "street-tennis": {
    file: tennis,
    scripts: {
      "game.ts": tennisGame,
      "config.ts": tennisConfig,
      "physics.ts": tennisPhysics,
      "characters.ts": tennisCharacters,
      "ai.ts": tennisAi,
      "court.ts": tennisCourt,
      "rules.ts": tennisRules,
      "ui.ts": tennisUi,
    },
  },
  "tower-siege": {
    file: tower,
    scripts: { "game.ts": towerGame, "config.ts": towerConfig, "siege.ts": towerDomain, "ui.ts": towerUi },
  },
  "kart-arena": {
    file: kart,
    scripts: { "game.ts": kartGame, "config.ts": kartConfig, "track.ts": kartDomain, "ui.ts": kartUi },
  },
  "domino-puzzler": {
    file: domino,
    scripts: { "game.ts": dominoGame, "config.ts": dominoConfig, "puzzle.ts": dominoDomain, "ui.ts": dominoUi },
  },
  "architectural-desk-lamp": {
    file: lamp,
    scripts: {
      "lamp.scene.ts": lampScript,
      "materials.ts": materialsScript,
      "studio.ts": studioScript,
      "lamp.scene.main.ts": lampMainScript,
    },
  },
  "chrono-studio-v2": { file: chrono, scripts: { "chrono.scene.ts": chronoScript } },
  "rams-speaker-01": { file: speaker, scripts: { "speaker.scene.ts": speakerScript } },
  "pavilion-courtyard": { file: pavilion, scripts: { "pavilion.scene.ts": pavilionScript } },
  "storybook-kingdom": {
    file: storybook,
    scripts: {
      "storybook.scene.ts": storybookScript,
      "storybook.palette.ts": storybookPalette,
      "storybook.lanterns.ts": storybookLanterns,
    },
  },
  "wayfarer-evolution": {
    file: wayfarer,
    scripts: { "wayfarer.scene.ts": wayfarerScript, "wayfarer.palette.ts": wayfarerPalette },
  },
  "empty-studio": { file: empty, scripts: { "empty.scene.ts": emptyScript } },
};

interface SeedFile extends Omit<Seed, "main_branch_script"> {
  script_files: string[];
  main_branch_script: string | null;
}

export function loadSeed(id: string): Seed | null {
  const entry = SEEDS[id as ProjectId];
  if (!entry) return null;
  const file = structuredClone(entry.file) as SeedFile;
  return {
    branch: file.branch,
    document: {
      ...file.document,
      scripts: file.script_files.map((name) => ({ name, source: entry.scripts[name] })),
    },
    main_branch_script: file.main_branch_script ? entry.scripts[file.main_branch_script] : null,
    threads: file.threads,
    turns: file.turns,
  };
}

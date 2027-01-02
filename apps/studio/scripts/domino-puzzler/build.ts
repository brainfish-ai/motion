//   node scripts/generate-seed.mjs domino-puzzler

import { box, seedBuilder } from "../seed-builder.ts";

export const SEED_ID = "domino-puzzler";
export const SCRIPT_FILES = ["game.ts", "config.ts", "puzzle.ts", "ui.ts"] as const;

export function build(scripts: Record<string, string>) {
  const seed = seedBuilder();
  seed.material("ground", "Ground", "#3a3f4c");
  seed.mesh("ground", "Ground", box([12, 0.2, 12]), "ground", { position: [0, -0.1, 0] });
  seed.camera("camera_play", "Play Camera", [0, 6, 12], [0, 0, 0], 35);
  seed.light("sun", "Sun", [-6, 10, 6], { kind: "directional", intensity: 0.9, kelvin: 5000, color: "#fff1e0", target: [0, 0, 0] });
  return seed.file({
    id: SEED_ID,
    name: "Domino Puzzler",
    scripts,
    order: SCRIPT_FILES,
    activeCamera: "camera_play",
    environment: { intensity: 1, rotation: 0, reflections: "studio", cyclorama_color: "#2a2d3a", sky: { zenith: "#28406b", horizon: "#c9d4e8", ground: "#3a3d45" } },
  });
}

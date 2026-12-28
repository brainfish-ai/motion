// The machine's metals and ceramic, and the ground, rock and water of the four places.
// Finishes people are likely to tune are bound to `wayfarer.palette.ts`.

import { read } from "../../src/engine/script.ts";
import type { Material, ScriptBinding } from "../../src/engine/types.ts";
import { type Kit, material } from "../storybook/kit.ts";

export const PALETTE = "wayfarer.palette.ts";

export const M = {
  brass: "brass",
  gold: "polished_brass",
  ceramic: "ceramic",
  gunmetal: "gunmetal",
  steel: "steel",
  rubber: "rubber",
  bronze: "bronze_gold",
  iris: "iris_glow",
  ember: "ember",
  lens: "pupil_glass",
  glass: "lens_glass",
  ochre: "ochre_stone",
  canyonSand: "canyon_sand",
  sandstone: "sandstone",
  sandstoneDark: "sandstone_dark",
  crag: "far_crag",
  duneSand: "dune_sand",
  beachSand: "beach_sand",
  sea: "turquoise_sea",
  seabed: "seabed",
  foam: "sea_foam",
  basalt: "basalt",
  basaltWet: "basalt_wet",
  plume: "thruster_plume",
  flame: "thruster_core",
  mist: "mist",
  surface: "water_surface",
  reefRock: "reef_rock",
  reefSand: "reef_sand",
  coralWarm: "coral_warm",
  coralRose: "coral_rose",
  coralSponge: "coral_sponge",
  kelp: "kelp",
  fish: "fish_gold",
  fishSilver: "fish_silver",
} as const;

/** Palette export name, document material id, display name. */
const BOUND: [string, string, string][] = [
  ["brass", M.brass, "Brushed Brass"],
  ["polishedBrass", M.gold, "Polished Brass"],
  ["ceramic", M.ceramic, "Satin Ceramic"],
  ["gunmetal", M.gunmetal, "Gunmetal Steel"],
  ["rubber", M.rubber, "Tread Rubber"],
  ["bronzeGold", M.bronze, "Bronze Gold"],
  ["sandstone", M.sandstone, "Warm Sandstone"],
  ["duneSand", M.duneSand, "Golden Sand"],
  ["basalt", M.basalt, "Columnar Basalt"],
  ["sea", M.sea, "Turquoise Sea"],
];

/** What a bound swatch can't say: metalness and the finish detail underneath. */
const FINISH: Record<string, Partial<Material>> = {
  [M.brass]: { metallic: 1, preset: "brushed_metal", film: { surface_kind: "metal", brushed: 0.72, weathering: 0.42, pattern_scale: 2.2, bump_strength: 0.28 } },
  [M.gold]: { metallic: 1, preset: "gold", film: { surface_kind: "metal", brushed: 0.35, weathering: 0.22, pattern_scale: 1.8, bump_strength: 0.16 } },
  [M.ceramic]: { preset: "ceramic", clearcoat: 0.65, clearcoat_roughness: 0.1, film: { surface_kind: "ceramic", weathering: 0.28, pattern_scale: 1.8, bump_strength: 0.18 } },
  [M.gunmetal]: { metallic: 0.92, preset: "brushed_metal", film: { surface_kind: "metal", brushed: 0.85, weathering: 0.52, pattern_scale: 2.4, bump_strength: 0.32 } },
  [M.rubber]: { film: { surface_kind: "panel", weathering: 0.65, pattern_scale: 2.5, bump_strength: 0.35 } },
  [M.bronze]: { metallic: 1, preset: "brushed_metal", film: { surface_kind: "metal", brushed: 0.78, weathering: 0.48, pattern_scale: 2.0, bump_strength: 0.3 } },
  [M.sandstone]: { preset: "rock", film: { surface_kind: "rock", pattern_scale: 1.35, bump_strength: 0.85, weathering: 0.72 } },
  [M.duneSand]: { film: { surface_kind: "sand", pattern_scale: 3.2, bump_strength: 0.18 } },
  [M.basalt]: { preset: "rock", film: { surface_kind: "rock", pattern_scale: 1.65, bump_strength: 0.9, weathering: 0.65 } },
  [M.sea]: { transmission: 0.32, ior: 1.33, film: { surface_kind: "water", pattern_scale: 1.4, bump_strength: 0.24, absorption: [0.38, 0.09, 0.05] } },
};

export function addMaterials(k: Kit, palette: string, bindings: ScriptBinding[]): void {
  for (const [name, id, label] of BOUND) {
    const block = `export const ${name} `;
    const bound = (param: "base_color" | "roughness", key: string) => {
      const binding: ScriptBinding = { script: PALETTE, block, key, min_decimals: 0, target: { kind: "material", material: id, param } };
      const value = read(palette, binding);
      if (value === null) throw new Error(`${PALETTE}: no \`${key}\` in \`${block}\``);
      bindings.push(binding);
      return value;
    };
    material(k, id, label, bound("base_color", "albedo") as string, {
      roughness: bound("roughness", "roughness") as number,
      ...FINISH[id],
    });
  }

  const paint = (id: string, name: string, color: string, rest: Partial<Material> = {}) => material(k, id, name, color, rest);
  const glow = (id: string, name: string, color: string, emissive: string, strength: number, rest: Partial<Material> = {}) =>
    material(k, id, name, color, { emissive, emissive_intensity: strength, roughness: 0.35, ...rest });

  paint(M.steel, "Shaft Steel", "#8b9098", { metallic: 1, roughness: 0.22, film: { surface_kind: "metal", brushed: 0.8, weathering: 0.3, pattern_scale: 2.6, bump_strength: 0.24 } });
  glow(M.iris, "Amber Iris", "#6a3408", "#ff8a14", 2.2, { roughness: 0.12, metallic: 0.3, clearcoat: 1, film: { surface_kind: "ceramic", bump_strength: 0.05 } });
  glow(M.ember, "Amber Ring", "#ffc061", "#ffa030", 3.6);
  paint(M.lens, "Pupil Glass", "#120c08", { roughness: 0.04, clearcoat: 1 });
  paint(M.glass, "Lens Glass", "#fff3e0", { transmission: 0.98, ior: 1.5, roughness: 0.02 });
  paint(M.ochre, "Ochre Stone", "#7c4212", { roughness: 0.32, clearcoat: 0.2, preset: "rock", film: { surface_kind: "rock", pattern_scale: 2.8, bump_strength: 0.62 } });
  paint(M.canyonSand, "Canyon Floor", "#bc824a", { roughness: 0.94, film: { surface_kind: "rock", pattern_scale: 0.35, bump_strength: 0.14, weathering: 0.25 } });
  paint(M.sandstoneDark, "Deep Sandstone", "#7a3f22", { roughness: 0.9, preset: "rock", film: { surface_kind: "rock", pattern_scale: 1.4, bump_strength: 0.9, weathering: 0.78 } });
  paint(M.crag, "Far Crag", "#aa613b", { roughness: 0.95, preset: "rock", film: { surface_kind: "rock", pattern_scale: 0.75, bump_strength: 0.88, weathering: 0.7 } });
  paint(M.beachSand, "Wet Sand", "#8c6b4d", { roughness: 0.68, film: { surface_kind: "wet_beach", pattern_scale: 2.2, bump_strength: 0.24, waterline_y: -0.14 } });
  paint(M.seabed, "Seabed", "#0f4a50", { roughness: 0.9, film: { surface_kind: "sand", pattern_scale: 1.6, bump_strength: 0.32 } });
  paint(M.foam, "Sea Foam", "#f1eee6", { roughness: 0.88, film: { surface_kind: "panel", bump_strength: 0.14 } });
  paint(M.basaltWet, "Wet Basalt", "#202229", { roughness: 0.24, clearcoat: 0.55, clearcoat_roughness: 0.08, preset: "rock", film: { surface_kind: "rock", pattern_scale: 1.8, bump_strength: 0.85, weathering: 0.55 } });
  glow(M.plume, "Thruster Plume", "#ff9a3c", "#ff6a0c", 0.7, { transmission: 0.93, ior: 1, roughness: 0.6 });
  glow(M.flame, "Thruster Core", "#ffc478", "#ff9526", 4.5);
  glow(M.mist, "Lift Mist", "#ffe8cc", "#ffc990", 0.045, { transmission: 0.95, ior: 1, roughness: 0.9 });
  paint(M.surface, "Water Surface", "#c8fbf5", { transmission: 0.97, ior: 1.33, roughness: 0.02, film: { surface_kind: "water", pattern_scale: 1.25, bump_strength: 0.2, absorption: [0.42, 0.11, 0.05] } });
  paint(M.reefRock, "Reef Rock", "#2b3f40", { roughness: 0.86, preset: "rock", film: { surface_kind: "rock", pattern_scale: 1.5, bump_strength: 0.85, weathering: 0.65 } });
  paint(M.reefSand, "Reef Sand", "#77917f", { roughness: 0.94, film: { surface_kind: "sand", pattern_scale: 2.2, bump_strength: 0.32 } });
  paint(M.coralWarm, "Staghorn Coral", "#d26b48", { roughness: 0.82, film: { surface_kind: "coral", pattern_scale: 2.1, bump_strength: 0.68 } });
  paint(M.coralRose, "Rose Coral", "#b84e62", { roughness: 0.84, film: { surface_kind: "coral", pattern_scale: 2.3, bump_strength: 0.62 } });
  paint(M.coralSponge, "Ochre Sponge", "#c88d3a", { roughness: 0.88, film: { surface_kind: "coral", pattern_scale: 1.8, bump_strength: 0.72 } });
  paint(M.kelp, "Kelp", "#3a5c22", { roughness: 0.56, clearcoat: 0.25, clearcoat_roughness: 0.25, film: { surface_kind: "kelp", pattern_scale: 1.9, bump_strength: 0.28 } });
  paint(M.fish, "Golden Fish", "#e3ad45", { metallic: 0.9, roughness: 0.22, film: { surface_kind: "metal", brushed: 0.4, pattern_scale: 4.0, bump_strength: 0.12 } });
  paint(M.fishSilver, "Silver Fish", "#9ec7d2", { metallic: 0.92, roughness: 0.18, film: { surface_kind: "metal", brushed: 0.35, pattern_scale: 4.0, bump_strength: 0.1 } });
}

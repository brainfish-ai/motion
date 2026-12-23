import { anodizedMetal, detailMaterial, matteBackdrop, swatch } from "@motion-sdk/scene";

export const graphite = anodizedMetal({
  albedo: "#2b2c30",
  roughness: 0.34,
  anisotropy: 0.48,
  grain: { axis: "y", density: 640 },
});

export const travertinePores = {
  type: "voronoi",
  scale: 24.0,
  seed: 1408,
  depth: 0.18,
  jitter: 0.72,
} as const;

export const travertineBase = detailMaterial({
  preset: "travertine",
  pores: travertinePores,
  roughness: 0.86,
  bump: 0.42,
  tint: "#d9d3c7",
});

export const cyclorama = matteBackdrop({
  albedo: "#1c1d20",
  roughness: 0.92,
  falloff: "soft",
  receiveContactShadow: true,
});

export const swatches = [
  swatch("Brushed Brass", "#c9a86a"),
  swatch("Graphite Anodize", "#2b2c30"),
  swatch("Travertine", "#d9d3c7"),
  swatch("Cyclorama", "#1c1d20"),
];

export function warmShift(hex: string, amount: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = Math.min(255, ((value >> 16) & 0xff) + amount);
  const g = (value >> 8) & 0xff;
  const b = Math.max(0, (value & 0xff) - amount);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export const finishes = {
  dial: { base: "#c9a86a", family: "anisotropic_metal" },
  stem: { base: "#2b2c30", family: "anodized_metal" },
  arm: { base: "#2b2c30", family: "anodized_metal" },
  head: { base: "#2b2c30", family: "anodized_metal" },
  base: { base: "#d9d3c7", family: "porous_stone" },
} as const;

export type FinishName = keyof typeof finishes;

export function finishFor(part: FinishName) {
  return finishes[part];
}

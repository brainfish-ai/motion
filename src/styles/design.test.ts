import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "src/styles");
const sheets = readdirSync(dir)
  .filter((file) => file.endsWith(".css"))
  .map((file) => [file, readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")] as const);
const base = sheets.find(([file]) => file === "base.css")![1];

function token(name: string): string {
  const value = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(base)?.[1];
  if (!value) throw new Error(`--${name} is not a six digit colour`);
  return value;
}

function luminance(hex: string): number {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const resting = ["bg-well", "bg-base", "bg-panel", "bg-elevated", "bg-control"];
const surfaces = [...resting, "bg-active", "bg-control-hover"];

describe("design tokens", () => {
  it.each(["ink-1", "ink-2", "accent-text", "success", "warning", "danger"])("%s reads on every surface", (ink) => {
    for (const surface of surfaces) expect(contrast(token(ink), token(surface)), surface).toBeGreaterThanOrEqual(4.5);
  });

  // Hovered and selected elements swap ink-3 for ink-2.
  it("muted ink reads on every resting surface", () => {
    for (const surface of resting) expect(contrast(token("ink-3"), token(surface)), surface).toBeGreaterThanOrEqual(4.5);
  });

  it("white reads on the primary button", () => {
    for (const fill of ["accent-solid", "accent-solid-hover"])
      expect(contrast(token("accent-ink"), token(fill)), fill).toBeGreaterThanOrEqual(4.5);
  });

  it("the focus ring stands out from every surface", () => {
    for (const surface of surfaces) expect(contrast(token("focus"), token(surface)), surface).toBeGreaterThanOrEqual(3);
  });
});

describe("borderless chrome", () => {
  // The selection box is drawn over the 3D viewport, not around a piece of interface.
  it("declares no border outside the viewport selection overlay", () => {
    const found: string[] = [];
    for (const [file, css] of sheets) {
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selector.trim() === ".sel-outline") continue;
        for (const [, property, value] of body.matchAll(/(?:^|;)\s*(border(?:-[a-z]+)*)\s*:\s*([^;]+)/g)) {
          if (property.includes("radius") || /^(0|none)$/.test(value.trim())) continue;
          found.push(`${file}: ${selector.trim()} { ${property}: ${value.trim()} }`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("draws no inset or ring shadows", () => {
    for (const [file, css] of sheets) expect(css, file).not.toMatch(/box-shadow:[^;]*(inset|\s0 0 0 \d+px)/);
  });
});

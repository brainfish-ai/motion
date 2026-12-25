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

/** A shadow layer with no blur is a hard edge: a ring, or a hairline along one side. */
function drawsLine(shadow: string): boolean {
  const layers = shadow.replace(/[a-z-]+\((?:[^()]|\([^()]*\))*\)/gi, "color").split(",");
  return layers.some((layer) => {
    const parts = layer.trim().split(/\s+/);
    if (parts.includes("inset")) return true;
    const [x = "0", y = "0", blur = "0", spread = "0"] = parts.filter((part) => /^-?\d*\.?\d+[a-z%]*$/i.test(part));
    // A viewport-sized spread is the matte outside the export frame, not a ring.
    if (/v(w|h|min|max)$/.test(spread)) return false;
    return parseFloat(blur) === 0 && [x, y, spread].some((length) => parseFloat(length) !== 0);
  });
}

/**
 * Every border or line a stylesheet draws on interface chrome.
 *
 * Intentional exception: the 2.5px coloured change bars in the code gutter
 * (`.scope-nodes .cl .gut.add` and `.gut.mod`) are status markers, not chrome
 * borders. The divider check stops at 1px, so they stay allowed.
 */
function lines(css: string): string[] {
  const found: string[] = [];
  const hairlines = new Set<string>();
  const filled = new Set<string>();
  for (const [, rawSelector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rawSelector.trim();
    const selectors = selector.split(/,(?![^()]*\))/).map((part) => part.trim());
    const focusOnly = selectors.every((part) => part.replace(/:not\([^()]*\)/g, "").includes(":focus-visible"));
    for (const [, property, rawValue] of body.matchAll(/(?:^|;)\s*([a-z-]+)\s*:\s*([^;]+)/g)) {
      const value = rawValue.replace("!important", "").trim();
      const none = /^(0(px)?|none|transparent)$/.test(value);
      const border = /^border(-[a-z]+)*$/.test(property) && !property.includes("radius");
      const outline = /^outline(-width|-style)?$/.test(property);
      const shadow = /^(-webkit-)?box-shadow$/.test(property);
      // The selection box is drawn over the 3D viewport, not around a piece of interface.
      const drawn =
        (border && !none && selector !== ".sel-outline") ||
        (outline && !none && !focusOnly) ||
        (shadow && drawsLine(value));
      if (drawn) found.push(`${selector} { ${property}: ${value} }`);

      if (/^((min-)?(height|width)|block-size|inline-size|flex-basis)$/.test(property) && /^(0?\.\d+|1)px$/.test(value))
        selectors.forEach((part) => hairlines.add(part));
      if (/^background(-color|-image)?$/.test(property) && !none) selectors.forEach((part) => filled.add(part));
    }
  }
  for (const selector of hairlines) if (filled.has(selector)) found.push(`${selector} is a filled 1px divider`);
  return found;
}

describe("borderless chrome", () => {
  it("draws no borders or lines in any stylesheet", () => {
    expect(sheets.flatMap(([file, css]) => lines(css).map((line) => `${file}: ${line}`))).toEqual([]);
  });

  it.each([
    ["a border", ".a { border: 1px solid #444; }"],
    ["a resting outline", ".a { outline: 1px solid #444; }"],
    ["an outline that is not limited to keyboard focus", ".a:focus-visible, .a:hover { outline: 1px solid #444; }"],
    ["an inset shadow", ".a { box-shadow: inset 0 0 0 1px #444; }"],
    ["an offset hairline shadow", ".a { box-shadow: 0 1px 0 #444; }"],
    ["a ring shadow", ".a { box-shadow: 0 0 0 1px #444; }"],
    ["a ring shadow with no space after the colon", ".a{box-shadow:0 0 0 1px #444}"],
    ["a ring behind a soft shadow", ".a { box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4), 0 0 0 1px #444; }"],
    ["a filled 1px-high divider", ".a { height: 1px; background: #444; }"],
    ["a filled 1px-wide divider split across rules", ".a { width: 1px; } .a { background-color: var(--ink-4); }"],
    ["a divider inside a media query", "@media (min-width: 1px) { .a { height: 1px; background: #444; } }"],
  ])("catches %s", (_, css) => {
    expect(lines(css)).toHaveLength(1);
  });

  it.each([
    ["a keyboard focus ring", ".a:focus-visible, .b:has(input:focus-visible) { outline: 2px solid var(--focus); }"],
    ["a removed outline", ".a { outline: none; border: 0; }"],
    ["a soft floating shadow", ".a { box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4); }"],
    ["the export frame matte", ".a { box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.45); }"],
    ["the gutter change bars", ".gut { width: 2.5px; height: 100%; } .gut { background: var(--success); }"],
  ])("allows %s", (_, css) => {
    expect(lines(css)).toEqual([]);
  });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { needsPrint } from "../src/needs-print.ts";

test("print visual-language fields trigger the opt-in print bundle", () => {
  const cases = [
    { materials: { m: { cel: { thresholds: [0.2, 0.7] } } } },
    { materials: { m: { hidden_line: { mode: "blueprint" } } } },
    { materials: { m: { water: { ripples: 1.0 } } } },
    { post: { stylise: { ink: 1, ink_mode: "depth_normal" } } },
    { post: { stylise: { halftone: 0.8, halftone_mode: "object" } } },
    { post: { stylise: { dither: 1, dither_mode: "one_bit_bayer8" } } },
    { post: { stylise: { riso: { ink_a: "#2a52be", ink_b: "#d93678" } } } },
    { post: { pixel_art: { size: 3, depth_contour: 0.8 } } },
    { post: { dof: { distance: 10, tilt: [0, 0.8] } } },
    { post: { passes: [{ name: "g", stage: "post", wgsl: "color=color;" }] } },
    { timeline: { duration: 4, hold_fps: 12 } },
    { environment: { fog: { density: 0.02, color: "#22122c", height: 0, max_opacity: 0.8 } } },
    { environment: { fog: { density: 0.02, shafts: 1, shaft_color: "#ffd9a0", anisotropy: 0.7 } } },
    { post: { ao: { strength: 0, contact_shadows: 0.7 } } },
    { lighting: { shadows: { light_size: 3 } } },
  ];
  for (const s of cases) {
    assert.equal(needsPrint(JSON.stringify(s)), true, JSON.stringify(s));
  }
});

test("plain PBR and basic stylise scenes stay off the print bundle", () => {
  const plain = {
    materials: { m: { color: "#e07a5f", shading: "toon", bands: 3 } },
    post: { bloom: 0.2, tone_mapping: "agx", stylise: { ink: 0.8, halftone: 0.4 } },
    timeline: { duration: 4 },
  };
  assert.equal(needsPrint(JSON.stringify(plain)), false);
});

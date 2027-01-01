// The oak reading desk, its candle and inkwell, and the open storybook.

import { spreadDrawing } from "./ink.ts";
import { BOOK, INK_DEPTH } from "./layout.ts";
import { box, cylinder, group, type Kit, lathe, mesh, plane, polygon, seeded, sphere, svg, text, torus } from "./kit.ts";

export function buildDesk(k: Kit) {
  group(k, "desk", { name: "Reading_Desk" });
  const rand = seeded(3);
  const top = -BOOK.cover - 0.04;
  const boards = 7;
  const width = 20;
  const each = 2.1;
  for (let i = 0; i < boards; i++) {
    const z = (i - (boards - 1) / 2) * each;
    mesh(k, `desk_board_${i + 1}`, rand() > 0.5 ? "oak" : "oak_dark", box([width, 0.3, each - 0.018], 0.02), {
      parent: "desk",
      at: [(rand() - 0.5) * 0.3, top - 0.15, z],
    });
  }
  mesh(k, "desk_shadow", "soft_shadow", plane(BOOK.width + 1.5, BOOK.depth + 1.4), { parent: "desk", at: [0.08, top + 0.004, 0.1] });

  group(k, "candle", { parent: "desk", at: [-5.0, top, -1.25] });
  mesh(k, "candle_dish", "lantern_brass", lathe([[0, 0], [0.34, 0], [0.4, 0.07], [0.36, 0.08], [0.1, 0.05], [0, 0.05]], 36), { parent: "candle" });
  mesh(k, "candle_wax", "wax", lathe([[0.11, 0], [0.11, 0.56], [0.09, 0.6], [0, 0.58]], 28), { parent: "candle", at: [0, 0.05, 0] });
  mesh(k, "candle_loop", "lantern_brass", torus(0.12, 0.022), { parent: "candle", at: [0.42, 0.07, 0] });
  mesh(k, "candle_flame", "flame", lathe([[0, 0], [0.04, 0.03], [0.045, 0.07], [0.02, 0.14], [0, 0.19]], 16), { parent: "candle", at: [0, 0.66, 0] });
  mesh(k, "candle_glow", "lantern_halo", plane(1.5, 1.5), { parent: "candle", at: [0, 0.74, 0] });

  group(k, "inkwell", { parent: "desk", at: [4.85, top, -1.5] });
  mesh(k, "inkwell_glass", "inkwell_glass", lathe([[0, 0], [0.3, 0], [0.34, 0.07], [0.3, 0.3], [0.15, 0.36], [0.14, 0.46], [0.17, 0.48], [0, 0.48]], 32), { parent: "inkwell" });
  mesh(k, "inkwell_collar", "lantern_brass", torus(0.15, 0.028), { parent: "inkwell", at: [0, 0.47, 0] });
  group(k, "quill", { parent: "desk", at: [4.95, top + 0.03, 0.35], turn: [-90, 0, 24] });
  mesh(k, "quill_vane", "quill_feather", polygon([[0, 0.15], [0.12, 0.5], [0.21, 1.05], [0.14, 1.55], [0, 1.85], [-0.1, 1.45], [-0.13, 0.9], [-0.08, 0.45]]), { parent: "quill" });
  mesh(k, "quill_shaft", "quill_shaft", box([0.022, 2.0, 0.012], 0.004), { parent: "quill", at: [0.005, 0.9, 0.012] });
  mesh(k, "quill_nib", "wrought_iron", polygon([[-0.028, 0], [0.028, 0], [0, -0.17]]), { parent: "quill", at: [0.005, -0.1, 0.02] });
}

export function buildBook(k: Kit) {
  group(k, "storybook", { name: "Open_Storybook" });
  const parent = "storybook";
  const half = BOOK.width / 2;
  mesh(k, "book_cover", "book_leather", box([BOOK.width + 0.34, 0.09, BOOK.depth + 0.3], 0.035), { parent, at: [0, -BOOK.cover + 0.006, 0] });
  for (const side of [-1, 1]) {
    const tag = side < 0 ? "left" : "right";
    for (let i = 0; i < 2; i++) {
      mesh(k, `leaves_${tag}_${i + 1}`, i === 0 ? "page_edge" : "parchment", box([half - 0.012 + (1 - i) * 0.05, 0.055, BOOK.depth + (1 - i) * 0.065], 0.014), {
        parent,
        at: [side * (half / 2 + (1 - i) * 0.022), -0.083 + i * 0.056, 0],
      });
    }
    for (const z of [-1, 1]) {
      mesh(k, `corner_${tag}_${z < 0 ? "back" : "front"}`, "lantern_brass", polygon([[0, 0], [-side * 0.42, 0], [0, -z * 0.42]]), {
        parent,
        at: [side * (half + 0.165), -BOOK.cover + 0.055, z * (BOOK.depth / 2 + 0.145)],
        turn: [90, 0, 0],
      });
    }
  }
  mesh(k, "gutter_shade", "gutter", plane(0.7, BOOK.depth), { parent, at: [0, 0.002, 0] });
  mesh(k, "ribbon", "terracotta", box([0.13, 0.012, 0.7], 0.004), { parent, at: [0.02, -0.05, BOOK.depth / 2 + 0.34], turn: [8, 4, 0] });
  mesh(k, "ribbon_tail", "terracotta", box([0.13, 0.012, 0.3], 0.004), { parent, at: [0.07, -0.13, BOOK.depth / 2 + 0.8], turn: [3, 14, 0] });

  const spread = spreadDrawing();
  svg(k, "spread_art", { src: spread.src, width: spread.width }, { parent, at: [0, 0.0025, 0], turn: [-90, 0, 0], size: [1, 1, INK_DEPTH], name: "Spread_Art" });

  const lines: [string, string, number, number, number, number][] = [
    ["title_chapter", "Chapter One", -2.55, -2.14, 0.125, 0],
    ["title_name", "The Lantern Court", -2.55, -1.9, 0.18, 0],
    ["body_left_1", "When the ink was dry,", -2.8, 1.56, 0.1, 2.2],
    ["body_left_2", "the little court stood up,", -2.8, 1.74, 0.1, 2.7],
    ["body_right_1", "and one by one", 2.8, 1.56, 0.1, 3.2],
    ["body_right_2", "its lanterns woke.", 2.8, 1.74, 0.1, 3.6],
  ];
  for (const [id, content, x, z, size, start] of lines) {
    // The heading is printed already; the verse types itself while the ink draws.
    const typed = start ? { animate_in: { preset: "typewriter" as const, start, stagger: 0.04 } } : {};
    text(k, id, "ink", { content, font: "playfair_display", size, align: "center", ...typed }, { parent, at: [x, 0.006, z], turn: [-90, 0, 0] });
  }
  mesh(k, "title_rule", "ink", box([0.9, 0.001, 0.008], 0), { parent, at: [-2.55, 0.004, -1.72] });
  mesh(k, "folio_left", "ink", sphere(0.012), { parent, at: [-2.04, 0.004, -1.72], size: [1, 0.1, 1] });
  mesh(k, "folio_right", "ink", sphere(0.012), { parent, at: [-3.06, 0.004, -1.72], size: [1, 0.1, 1] });
  mesh(k, "bookmark_pin", "lantern_brass", cylinder(0.03, 0.02), { parent, at: [0.02, 0.012, BOOK.depth / 2 - 0.02] });
}

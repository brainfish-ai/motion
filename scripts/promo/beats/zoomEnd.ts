import { GRID_EMBLEMS, SVG_PRECISION_DIAL, SVG_STUDIO_MARK } from "../artwork.ts";
import {
  type BeatResult,
  chromeHeaderFooter,
  PALETTE,
  shapeNode,
  STAGE_X,
  svgNode,
  textNode,
  track,
} from "../palette.ts";

// Beat 7 (40s - 44s): Continuous orthographic camera zoom (100% -> 800%) into precision dial.
export function buildZoomBeat(): BeatResult {
  const cx = STAGE_X.zoom;
  const objects = [
    ...chromeHeaderFooter("b7", cx, "07  ORTHOGRAPHIC ZOOM · 100% TO 800%", "07 / 08"),
    svgNode("b7_dial", SVG_PRECISION_DIAL, {
      pos: [cx, 0],
      width: 4.15,
      layer: 6,
    }),
    // Outer wide-shot labels anchor the start of the zoom.
    textNode("b7_lbl_left", "100%", {
      pos: [cx - 3.35, 0],
      font: "jetbrains_mono",
      size: 0.24,
      align: "center",
      color: PALETTE.slate,
      layer: 12,
    }),
    textNode("b7_lbl_right", "800%", {
      pos: [cx + 3.35, 0],
      font: "jetbrains_mono",
      size: 0.28,
      align: "center",
      color: PALETTE.cobalt,
      layer: 12,
      dynamic: {
        counter: { from: 100, to: 800, start: 40.25, duration: 3.3, suffix: "%", easing: "ease_in_out" },
      },
    }),
    // Micro-typography tucked neatly inside the inner ring, sharp at 800% zoom.
    textNode("b7_micro_top", "VECTOR PRECISION", {
      pos: [cx, -0.175, 0.25],
      font: "jetbrains_mono",
      size: 0.036,
      align: "center",
      color: PALETTE.ink,
      letter_spacing: 0.05,
      layer: 14,
    }),
    textNode("b7_micro_bot", "ZERO PIXELATION · 800%", {
      pos: [cx, -0.23, 0.25],
      font: "jetbrains_mono",
      size: 0.023,
      align: "center",
      color: PALETTE.cobalt,
      letter_spacing: 0.04,
      layer: 14,
    }),
  ];

  return { objects, tracks: [] };
}

// Beat 8 (44s - 48s): Pull-out wall of 15 original vector emblems landing on Motion Studio end card.
export function buildGridEndBeat(): BeatResult {
  const cx = STAGE_X.grid;
  const cols = 5;
  const rows = 3;
  const stepX = 1.92;
  const stepY = 1.84;
  const objects = [];
  const tracks = [];

  GRID_EMBLEMS.forEach((markup, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = cx + (col - (cols - 1) / 2) * stepX;
    const y = ((rows - 1) / 2 - row) * stepY;
    objects.push(
      svgNode(`b8_tile_${idx}`, markup, {
        pos: [x, y],
        width: 1.48,
        layer: 4,
      }),
    );
  });

  // Soft warm paper scrim settles gently over the grid for high-contrast end-card legibility.
  objects.push(
    shapeNode("b8_scrim", { type: "shape", rect: [13, 8] }, "paper", {
      pos: [cx, 0, 0.22],
      layer: 9,
      opacity: 0,
    }),
    shapeNode("b8_card_shadow", { type: "shape", rect: [6.2, 3.45], radius: 0.28 }, "surface_deep", {
      pos: [cx + 0.12, -0.12, 0.26],
      layer: 10,
      opacity: 0,
    }),
    shapeNode("b8_card_bg", { type: "shape", rect: [6.2, 3.45], radius: 0.28 }, "paper_bright", {
      pos: [cx, 0, 0.28],
      layer: 11,
      opacity: 0,
    }),
    shapeNode("b8_card_bd", { type: "shape", rect: [6.2, 3.45], radius: 0.28, stroke: 0.024 }, "ink", {
      pos: [cx, 0, 0.3],
      layer: 12,
      opacity: 0,
    }),
    svgNode("b8_logo", SVG_STUDIO_MARK, {
      pos: [cx, 0.78, 0.32],
      width: 0.94,
      layer: 14,
      opacity: 0,
      scale: 0.85,
    }),
    textNode("b8_title", "Motion Studio", {
      pos: [cx, -0.06, 0.34],
      font: "space_grotesk",
      size: 0.46,
      align: "center",
      color: PALETTE.ink,
      layer: 14,
      opacity: 0,
    }),
    textNode("b8_sub", "SVG + 2D Motion Graphics", {
      pos: [cx, -0.68, 0.34],
      font: "jetbrains_mono",
      size: 0.165,
      align: "center",
      color: PALETTE.cobalt,
      letter_spacing: 0.05,
      layer: 14,
      opacity: 0,
    }),
    textNode("b8_foot", "@motion-sdk/core  ·  orthographic vector engine", {
      pos: [cx, -1.24, 0.34],
      font: "jetbrains_mono",
      size: 0.105,
      align: "center",
      color: PALETTE.slate,
      letter_spacing: 0.04,
      layer: 14,
      opacity: 0,
    }),
  );

  tracks.push(
    track("b8_scrim_op", "b8_scrim", "opacity", [
      [45.15, 0, "ease_in_out"],
      [45.85, 0.88],
    ]),
    track("b8_sh_op", "b8_card_shadow", "opacity", [
      [45.25, 0, "ease_out"],
      [45.7, 1],
    ]),
    track("b8_bg_op", "b8_card_bg", "opacity", [
      [45.25, 0, "ease_out"],
      [45.7, 1],
    ]),
    track("b8_bd_op", "b8_card_bd", "opacity", [
      [45.25, 0, "ease_out"],
      [45.7, 1],
    ]),
    track("b8_logo_op", "b8_logo", "opacity", [
      [45.35, 0, "ease_out"],
      [45.75, 1],
    ]),
    track("b8_logo_sc", "b8_logo", "scale", [
      [45.35, 0.82, "ease_out"],
      [45.85, 1],
    ]),
    track("b8_title_op", "b8_title", "opacity", [
      [45.45, 0, "ease_out"],
      [45.85, 1],
    ]),
    track("b8_sub_op", "b8_sub", "opacity", [
      [45.6, 0, "ease_out"],
      [46.0, 1],
    ]),
    track("b8_foot_op", "b8_foot", "opacity", [
      [45.75, 0, "ease_out"],
      [46.15, 1],
    ]),
  );

  return { objects, tracks };
}

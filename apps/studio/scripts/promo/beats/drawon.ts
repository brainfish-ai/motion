import { SVG_MONOMARK_FILLED } from "../artwork.ts";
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

// Beat 2 (6s - 12s): Stroke-to-fill vector draw-on using trim_end transitioning into filled SVG.
export function buildDrawonBeat(): BeatResult {
  const cx = STAGE_X.drawon;
  const ex = cx - 2.1;
  const ey = -0.06;

  const objects = [
    ...chromeHeaderFooter("b2", cx, "02  STROKE TO FILL · TRIM PATHS", "02 / 08"),
    shapeNode("b2_stage_bg", { type: "shape", rect: [4.1, 3.95], radius: 0.18 }, "paper_bright", {
      pos: [ex, ey],
      layer: 2,
    }),
    shapeNode("b2_stage_bd", { type: "shape", rect: [4.1, 3.95], radius: 0.18, stroke: 0.018 }, "rule", {
      pos: [ex, ey],
      layer: 3,
    }),
    shapeNode("b2_axis_h", { type: "shape", line: [[-1.7, 0], [1.7, 0]], stroke: 0.01 }, "rule", {
      pos: [ex, ey],
      layer: 4,
    }),
    shapeNode("b2_axis_v", { type: "shape", line: [[0, -1.7], [0, 1.7]], stroke: 0.01 }, "rule", {
      pos: [ex, ey],
      layer: 4,
    }),
    shapeNode("b2_ring_outer", { type: "shape", circle: 1.44, stroke: 0.058, round: true, trim: [0, 0] }, "ink", {
      pos: [ex, ey],
      layer: 7,
    }),
    shapeNode(
      "b2_diamond_stroke",
      {
        type: "shape",
        polygon: [
          [0, 1.2],
          [1.2, 0],
          [0, -1.2],
          [-1.2, 0],
        ],
        radius: 0.16,
        stroke: 0.046,
        round: true,
        trim: [0, 0],
      },
      "slate",
      { pos: [ex, ey], layer: 8 },
    ),
    shapeNode(
      "b2_m_stroke",
      {
        type: "shape",
        line: [
          [-0.8, -0.56],
          [-0.8, 0.54],
          [0, -0.2],
          [0.8, 0.54],
          [0.8, -0.56],
        ],
        stroke: 0.095,
        round: true,
        trim: [0, 0],
      },
      "cobalt",
      { pos: [ex, ey], layer: 9 },
    ),
    shapeNode("b2_apex_ring", { type: "shape", circle: 0.15, stroke: 0.048, round: true, trim: [0, 0] }, "cobalt", {
      pos: [ex, ey + 0.52],
      layer: 10,
    }),
    svgNode("b2_monomark_fill", SVG_MONOMARK_FILLED, {
      pos: [ex, ey],
      width: 3.55,
      layer: 11,
      opacity: 0,
    }),
  ];

  const tracks = [
    track("b2_ring_trim", "b2_ring_outer", "trim_end", [
      [6.35, 0, "ease_in_out"],
      [7.85, 1],
    ]),
    track("b2_dia_trim", "b2_diamond_stroke", "trim_end", [
      [6.85, 0, "ease_in_out"],
      [8.35, 1],
    ]),
    track("b2_m_trim", "b2_m_stroke", "trim_end", [
      [7.35, 0, "ease_in_out"],
      [9.05, 1],
    ]),
    track("b2_apex_trim", "b2_apex_ring", "trim_end", [
      [8.6, 0, "ease_out"],
      [9.25, 1],
    ]),
    track("b2_fill_op", "b2_monomark_fill", "opacity", [
      [9.35, 0, "ease_in_out"],
      [10.25, 1],
    ]),
    track("b2_fill_sc", "b2_monomark_fill", "scale", [
      [9.35, 0.96, "ease_out"],
      [10.35, 1],
    ]),
    track("b2_ring_op", "b2_ring_outer", "opacity", [
      [9.5, 1, "ease_out"],
      [10.3, 0],
    ]),
    track("b2_dia_op", "b2_diamond_stroke", "opacity", [
      [9.5, 1, "ease_out"],
      [10.3, 0],
    ]),
    track("b2_m_op", "b2_m_stroke", "opacity", [
      [9.5, 1, "ease_out"],
      [10.3, 0],
    ]),
    track("b2_apex_op", "b2_apex_ring", "opacity", [
      [9.5, 1, "ease_out"],
      [10.3, 0],
    ]),
  ];

  // Generously spaced single-line right column kept well inside x <= cx + 4.75.
  const lx = cx + 0.55;
  const specCx = cx + 2.6;
  const specW = 4.1;
  const barW = 3.6;

  objects.push(
    textNode("b2_tag", "GEOMETRIC EMBLEM", {
      pos: [lx, 1.62],
      font: "jetbrains_mono",
      size: 0.12,
      align: "left",
      color: PALETTE.cobalt,
      letter_spacing: 0.08,
      layer: 12,
    }),
    textNode("b2_title_a", "Progressive", {
      pos: [lx, 1.15],
      font: "space_grotesk",
      size: 0.34,
      align: "left",
      color: PALETTE.ink,
      layer: 12,
      animate_in: { preset: "fade_up", start: 6.2, stagger: 0.02 },
    }),
    textNode("b2_title_b", "Path Draw-On", {
      pos: [lx, 0.66],
      font: "space_grotesk",
      size: 0.34,
      align: "left",
      color: PALETTE.ink,
      layer: 12,
      animate_in: { preset: "fade_up", start: 6.45, stagger: 0.02 },
    }),
    textNode("b2_desc", "Hairline strokes animate via trim_end,\nthen settle into flat layered vector fills.", {
      pos: [lx, -0.02],
      font: "inter",
      size: 0.155,
      align: "left",
      color: PALETTE.slate,
      layer: 12,
    }),
    shapeNode("b2_spec_card", { type: "shape", rect: [specW, 1.38], radius: 0.14 }, "surface", {
      pos: [specCx, -1.16],
      layer: 5,
    }),
    shapeNode("b2_spec_bd", { type: "shape", rect: [specW, 1.38], radius: 0.14, stroke: 0.015 }, "rule", {
      pos: [specCx, -1.16],
      layer: 6,
    }),
    textNode("b2_spec_lbl", "trim_end", {
      pos: [specCx - barW / 2, -0.78],
      font: "jetbrains_mono",
      size: 0.13,
      align: "left",
      color: PALETTE.slate,
      layer: 12,
    }),
    textNode("b2_spec_pct", "100%", {
      pos: [specCx + barW / 2, -0.78],
      font: "jetbrains_mono",
      size: 0.24,
      align: "right",
      color: PALETTE.cobalt,
      layer: 12,
      dynamic: {
        counter: { from: 0, to: 100, start: 6.35, duration: 2.9, suffix: "%", easing: "ease_in_out" },
      },
    }),
    shapeNode("b2_bar_bg", { type: "shape", rect: [barW, 0.14], radius: 0.07 }, "surface_deep", {
      pos: [specCx, -1.16],
      layer: 7,
    }),
    shapeNode("b2_bar_fill", { type: "shape", rect: [barW, 0.14], radius: 0.07 }, "cobalt", {
      pos: [specCx - barW / 2, -1.16],
      layer: 8,
      scale: [0.02, 1, 1],
    }),
    textNode("b2_spec_meta", "cap: round    easing: cubic_in_out", {
      pos: [specCx - barW / 2, -1.56],
      font: "jetbrains_mono",
      size: 0.11,
      align: "left",
      color: PALETTE.slate,
      layer: 12,
    }),
  );

  tracks.push(
    track("b2_bar_sx", "b2_bar_fill", "scale.x", [
      [6.35, 0.001, "ease_in_out"],
      [9.25, 1],
    ]),
    track("b2_bar_px", "b2_bar_fill", "pos.x", [
      [6.35, specCx - barW / 2, "ease_in_out"],
      [9.25, specCx],
    ]),
  );

  return { objects, tracks };
}

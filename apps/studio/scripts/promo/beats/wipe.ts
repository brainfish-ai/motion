import {
  SVG_PAVILION_COLOR_BACK,
  SVG_PAVILION_COLOR_FRONT,
  SVG_PAVILION_WIRE,
} from "../artwork.ts";
import {
  type BeatResult,
  chromeHeaderFooter,
  group,
  PALETTE,
  pillNodes,
  shapeNode,
  STAGE_X,
  svgNode,
  textNode,
  track,
} from "../palette.ts";

// Beat 5 (28s - 34s): Wireframe-to-color clip-masked horizontal wipe reveal.
export function buildWipeBeat(): BeatResult {
  const cx = STAGE_X.wipe;
  const artW = 7.1;
  const artH = (artW * 360) / 640; // 3.99375
  const artY = -0.32;

  const objects = [
    ...chromeHeaderFooter("b5", cx, "05  CLIP MASK · WIREFRAME TO COLOR", "05 / 08"),
    textNode("b5_heading", "Clean Wireframe to Flat Vector Color", {
      pos: [cx, 2.04],
      font: "space_grotesk",
      size: 0.3,
      align: "center",
      color: PALETTE.ink,
      layer: 12,
      animate_in: { preset: "fade_up", start: 28.15, stagger: 0.014 },
    }),
    // Base monochrome wireframe layer.
    svgNode("b5_wire", SVG_PAVILION_WIRE, {
      pos: [cx, artY, 0],
      width: artW,
      layer: 4,
    }),
    // Clip holder slides left-to-right; split color SVGs counter-translate inside it so clip stays razor-sharp.
    group("b5_wipe_clip", {
      pos: [cx - artW, artY, 0.04],
      layer: 8,
      clip: { rect: [artW, artH + 0.2] },
    }),
    svgNode("b5_color_back", SVG_PAVILION_COLOR_BACK, {
      parent: "b5_wipe_clip",
      pos: [artW, 0, 0],
      width: artW,
      layer: 8,
    }),
    svgNode("b5_color_front", SVG_PAVILION_COLOR_FRONT, {
      parent: "b5_wipe_clip",
      pos: [artW, 0, 0.03],
      width: artW,
      layer: 9,
    }),
    // Crisp cobalt divider bar + circular knob sliding along the exact clip edge (explicit +Z sits cleanly in front of SVGs).
    shapeNode("b5_divider", { type: "shape", rect: [0.042, artH - 0.36] }, "cobalt", {
      pos: [cx - artW / 2, artY, 0.28],
      layer: 15,
    }),
    shapeNode("b5_knob_fill", { type: "shape", circle: 0.175 }, "cobalt", {
      pos: [cx - artW / 2, artY, 0.3],
      layer: 16,
    }),
    shapeNode("b5_knob_ring", { type: "shape", circle: 0.175, stroke: 0.03 }, "paper_bright", {
      pos: [cx - artW / 2, artY, 0.31],
      layer: 17,
    }),
    shapeNode("b5_knob_dot", { type: "shape", circle: 0.05 }, "paper_bright", {
      pos: [cx - artW / 2, artY, 0.32],
      layer: 18,
    }),
    // Editorial labels tucked neatly inside top corners with explicit +Z so SVG never overlaps them.
    ...pillNodes("b5_lbl_color", cx - 2.45, 1.18, "FILLED VECTOR", {
      width: 1.5,
      height: 0.3,
      fill: "cobalt",
      border: "none",
      textColor: PALETTE.paperBright,
      fontSize: 0.095,
      layer: 18,
    }).map((o, idx) => ({ ...o, transform: { ...o.transform, position: [o.transform.position[0], o.transform.position[1], 0.34 + idx * 0.01] as [number, number, number] } })),
    ...pillNodes("b5_lbl_wire", cx + 2.52, 1.18, "WIREFRAME", {
      width: 1.24,
      height: 0.3,
      fill: "paper_bright",
      border: "ink",
      textColor: PALETTE.ink,
      fontSize: 0.095,
      layer: 18,
    }).map((o, idx) => ({ ...o, transform: { ...o.transform, position: [o.transform.position[0], o.transform.position[1], 0.34 + idx * 0.01] as [number, number, number] } })),
  ];

  // Sweep from 14% -> 84% -> 50% -> 94% so mid-beat frames always showcase the split wipe clearly.
  const revealStops: Array<[number, number, "linear" | "ease_in_out" | "ease_out"]> = [
    [28.0, 0.14, "ease_in_out"],
    [29.1, 0.24, "ease_in_out"],
    [30.9, 0.56, "ease_in_out"],
    [32.2, 0.84, "ease_in_out"],
    [33.5, 0.96, "ease_out"],
  ];

  const tracks = [
    track(
      "b5_clip_x",
      "b5_wipe_clip",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, cx - artW * (1 - p), e]),
    ),
    track(
      "b5_color_b_x",
      "b5_color_back",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, artW * (1 - p), e]),
    ),
    track(
      "b5_color_f_x",
      "b5_color_front",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, artW * (1 - p), e]),
    ),
    track(
      "b5_div_x",
      "b5_divider",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, cx - artW / 2 + artW * p, e]),
    ),
    track(
      "b5_knob_f_x",
      "b5_knob_fill",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, cx - artW / 2 + artW * p, e]),
    ),
    track(
      "b5_knob_r_x",
      "b5_knob_ring",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, cx - artW / 2 + artW * p, e]),
    ),
    track(
      "b5_knob_d_x",
      "b5_knob_dot",
      "pos.x",
      revealStops.map(([t, p, e]) => [t, cx - artW / 2 + artW * p, e]),
    ),
  ];

  return { objects, tracks };
}

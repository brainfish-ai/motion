import {
  type BeatResult,
  chromeHeaderFooter,
  PALETTE,
  pillNodes,
  shapeNode,
  STAGE_X,
  textNode,
  track,
} from "../palette.ts";

// Beat 6 (34s - 40s): Factual engine capabilities with dynamic counter text and animated bars.
export function buildMetricsBeat(): BeatResult {
  const cx = STAGE_X.metrics;
  const objects = [
    ...chromeHeaderFooter("b6", cx, "06  NATIVE VECTOR CAPABILITIES", "06 / 08"),
    textNode("b6_heading", "Built for Crisp Vector Motion", {
      pos: [cx, 1.72],
      font: "space_grotesk",
      size: 0.48,
      align: "center",
      color: PALETTE.ink,
      layer: 12,
      animate_in: { preset: "fade_up", start: 34.18, stagger: 0.02 },
    }),
  ];
  const tracks = [];

  const cards = [
    {
      id: "c0",
      x: cx - 3.15,
      value: 6,
      suffix: "",
      title: "BUNDLED FONTS",
      sub: "Inter, Space Grotesk,\nJetBrains Mono, Playfair",
      barColor: "ink",
      barFrac: 0.72,
      start: 34.4,
      dur: 1.0,
    },
    {
      id: "c1",
      x: cx,
      value: 100,
      suffix: "%",
      title: "VECTOR SCALING",
      sub: "Resolution-independent\nSVG and 2D shape paths",
      barColor: "cobalt",
      barFrac: 1.0,
      start: 34.65,
      dur: 1.35,
    },
    {
      id: "c2",
      x: cx + 3.15,
      value: 4,
      suffix: "",
      title: "SHOT TRANSITIONS",
      sub: "Flash, fade, wipe, and\nwhip pan with easing",
      barColor: "ink",
      barFrac: 0.56,
      start: 34.9,
      dur: 1.0,
    },
  ];

  const cardW = 2.86;
  const cardH = 2.7;
  const cardY = -0.1;
  const barMaxW = 2.24;

  for (const c of cards) {
    const barW = barMaxW * c.barFrac;
    objects.push(
      shapeNode(`b6_${c.id}_bg`, { type: "shape", rect: [cardW, cardH], radius: 0.18 }, "paper_bright", {
        pos: [c.x, cardY],
        layer: 4,
      }),
      shapeNode(
        `b6_${c.id}_bd`,
        { type: "shape", rect: [cardW, cardH], radius: 0.18, stroke: c.barColor === "cobalt" ? 0.025 : 0.016 },
        c.barColor === "cobalt" ? "cobalt" : "rule_strong",
        { pos: [c.x, cardY], layer: 5 },
      ),
      textNode(`b6_${c.id}_num`, `${c.value}${c.suffix}`, {
        pos: [c.x, cardY + 0.56],
        font: "display_black",
        size: 0.6,
        align: "center",
        color: c.barColor === "cobalt" ? PALETTE.cobalt : PALETTE.ink,
        layer: 12,
        dynamic: {
          counter: {
            from: 0,
            to: c.value,
            start: c.start,
            duration: c.dur,
            suffix: c.suffix,
            easing: "ease_out",
          },
        },
      }),
      textNode(`b6_${c.id}_title`, c.title, {
        pos: [c.x, cardY - 0.18],
        font: "jetbrains_mono",
        size: 0.135,
        align: "center",
        color: PALETTE.ink,
        letter_spacing: 0.06,
        layer: 12,
      }),
      textNode(`b6_${c.id}_sub`, c.sub, {
        pos: [c.x, cardY - 0.62],
        font: "inter",
        size: 0.14,
        align: "center",
        color: PALETTE.slate,
        layer: 12,
      }),
      shapeNode(`b6_${c.id}_track`, { type: "shape", rect: [barMaxW, 0.12], radius: 0.06 }, "surface", {
        pos: [c.x, cardY - 1.05],
        layer: 6,
      }),
      shapeNode(`b6_${c.id}_bar`, { type: "shape", rect: [barW, 0.12], radius: 0.06 }, c.barColor, {
        pos: [c.x - barMaxW / 2, cardY - 1.05],
        layer: 7,
        scale: [0.01, 1, 1],
      }),
    );

    tracks.push(
      track(`b6_${c.id}_bar_sx`, `b6_${c.id}_bar`, "scale.x", [
        [c.start, 0.01, "ease_out"],
        [c.start + c.dur, 1],
      ]),
      track(`b6_${c.id}_bar_px`, `b6_${c.id}_bar`, "pos.x", [
        [c.start, c.x - barMaxW / 2, "ease_out"],
        [c.start + c.dur, c.x - barMaxW / 2 + barW / 2],
      ]),
    );
  }

  // Bottom horizontal feature pill strip.
  const features = ["svg", "shape", "text", "clip", "layer", "ortho", "shots"];
  const totalWidth = features.length * 1.18;
  features.forEach((feat, i) => {
    const px = cx - totalWidth / 2 + 0.59 + i * 1.18;
    objects.push(
      ...pillNodes(`b6_pill_${feat}`, px, -1.94, feat, {
        width: 0.98,
        height: 0.34,
        fill: feat === "svg" || feat === "ortho" ? "cobalt_soft" : "surface",
        border: feat === "svg" || feat === "ortho" ? "cobalt" : "rule_strong",
        textColor: feat === "svg" || feat === "ortho" ? PALETTE.cobaltDeep : PALETTE.ink,
        fontSize: 0.11,
        layer: 8,
      }),
    );
  });

  return { objects, tracks };
}

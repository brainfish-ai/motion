import {
  SVG_ACOUSTIC_WAVE,
  SVG_BOTANICAL_LEAF,
  SVG_ISO_CUBE,
  SVG_MOUNTAIN_BADGE,
} from "../artwork.ts";
import {
  type BeatResult,
  chromeHeaderFooter,
  PALETTE,
  pillNodes,
  shapeNode,
  STAGE_X,
  svgNode,
  textNode,
  track,
} from "../palette.ts";

interface GalleryCardSpec {
  key: string;
  cx: number;
  startSec: number;
  index: string;
  title: string;
  prompt: string;
  svg: string;
  stats: [string, string, string];
  pageTag: string;
}

// Beat 3 (12s - 20s): Four crisp editorial poster cuts at 2.0s each.
export function buildGalleryBeat(): BeatResult {
  const cards: GalleryCardSpec[] = [
    {
      key: "g1",
      cx: STAGE_X.galleryPeak,
      startSec: 12.0,
      index: "01",
      title: "Mountain Peak Badge",
      prompt: '"alpine peak, flat ink, cobalt sun"',
      svg: SVG_MOUNTAIN_BADGE,
      stats: ["9 PATHS", "LAYER 0-6", "UNLIT"],
      pageTag: "03A / 08",
    },
    {
      key: "g2",
      cx: STAGE_X.galleryLeaf,
      startSec: 14.0,
      index: "02",
      title: "Botanical Leaf Mark",
      prompt: '"leaf stamp, round bezier veins"',
      svg: SVG_BOTANICAL_LEAF,
      stats: ["6 PATHS", "ROUND CAPS", "VECTOR"],
      pageTag: "03B / 08",
    },
    {
      key: "g3",
      cx: STAGE_X.galleryCube,
      startSec: 16.0,
      index: "03",
      title: "Isometric Cube Icon",
      prompt: '"iso cube, architectural cutaway"',
      svg: SVG_ISO_CUBE,
      stats: ["8 PATHS", "ORTHO GRID", "SHARP"],
      pageTag: "03C / 08",
    },
    {
      key: "g4",
      cx: STAGE_X.galleryWave,
      startSec: 18.0,
      index: "04",
      title: "Acoustic Wave Mark",
      prompt: '"harmonic wave, rounded bars"',
      svg: SVG_ACOUSTIC_WAVE,
      stats: ["10 PATHS", "PARAMETRIC", "CRISP"],
      pageTag: "03D / 08",
    },
  ];

  const objects = [];
  const tracks = [];

  for (const card of cards) {
    const { key, cx, startSec } = card;
    const artX = cx - 2.25;
    const rightLeft = cx + 0.25;

    objects.push(
      ...chromeHeaderFooter(key, cx, "03  LAYERED SVG COMPOSITIONS", card.pageTag),
      // Crisp display specimen number above top-left of card.
      textNode(`${key}_num`, card.index, {
        pos: [cx - 4.18, 1.56],
        font: "playfair_display",
        size: 0.56,
        align: "center",
        color: PALETTE.ruleStrong,
        layer: 9,
      }),
      shapeNode(`${key}_shadow`, { type: "shape", rect: [3.2, 3.2], radius: 0.34 }, "surface_deep", {
        pos: [artX + 0.13, -0.02],
        layer: 3,
      }),
      svgNode(`${key}_art`, card.svg, {
        pos: [artX, 0.1],
        width: 3.16,
        layer: 6,
        scale: 0.9,
      }),
      textNode(`${key}_cat`, `SPECIMEN ${card.index}`, {
        pos: [rightLeft, 1.12],
        font: "jetbrains_mono",
        size: 0.125,
        align: "left",
        color: PALETTE.cobalt,
        letter_spacing: 0.08,
        layer: 10,
      }),
      textNode(`${key}_title`, card.title, {
        pos: [rightLeft, 0.58],
        font: "space_grotesk",
        size: 0.29,
        align: "left",
        color: PALETTE.ink,
        layer: 10,
        animate_in: { preset: "fade_up", start: startSec + 0.1, stagger: 0.014 },
      }),
      ...pillNodes(`${key}_prompt`, rightLeft + 2.1, -0.18, card.prompt, {
        width: 4.2,
        height: 0.48,
        fill: "surface",
        border: "rule_strong",
        textColor: PALETTE.ink,
        fontSize: 0.098,
        layer: 8,
      }),
      ...pillNodes(`${key}_st0`, rightLeft + 0.62, -0.92, card.stats[0], {
        width: 1.24,
        height: 0.36,
        fill: "ink",
        border: "none",
        textColor: PALETTE.paperBright,
        fontSize: 0.1,
        layer: 8,
      }),
      ...pillNodes(`${key}_st1`, rightLeft + 2.02, -0.92, card.stats[1], {
        width: 1.32,
        height: 0.36,
        fill: "cobalt_soft",
        border: "cobalt",
        textColor: PALETTE.cobaltDeep,
        fontSize: 0.1,
        layer: 8,
      }),
      ...pillNodes(`${key}_st2`, rightLeft + 3.42, -0.92, card.stats[2], {
        width: 1.2,
        height: 0.36,
        fill: "paper_bright",
        border: "rule_strong",
        textColor: PALETTE.slate,
        fontSize: 0.1,
        layer: 8,
      }),
    );

    tracks.push(
      track(`${key}_art_sc`, `${key}_art`, "scale", [
        [startSec, 0.88, "ease_out"],
        [startSec + 0.45, 1.0, "ease_in_out"],
        [startSec + 1.95, 1.03],
      ]),
      track(`${key}_art_y`, `${key}_art`, "pos.y", [
        [startSec, -0.06, "ease_out"],
        [startSec + 0.45, 0.1],
      ]),
    );
  }

  return { objects, tracks };
}

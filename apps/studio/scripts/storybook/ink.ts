// Hand-inked drawings for the spread and its pop-up layers. Coordinates are world metres,
// drawn at 100 SVG units per metre, so every cut-out matches the sculpture behind it.

import {
  AMBER_WASH,
  BOOK,
  CYPRESSES,
  FOUNTAIN,
  GATE,
  HALL,
  INK,
  LEAF_ON_PAPER,
  LEAF_WASH,
  PAPER,
  PAPER_SHADE,
  POSTS,
  SLATE_WASH,
  SPIRES,
  STONE_WASH,
  TERRA_WASH,
  TURRET,
} from "./layout.ts";
import { seeded } from "./kit.ts";

type P = [number, number];

export interface Drawing {
  src: string;
  width: number;
  /** Part ids of the long strokes that draw on, in order. */
  strokes: string[];
}

class Sheet {
  private paper: string[] = [];
  private wash: string[] = [];
  // The renderer stands each painted element a step in front of the one before it, so pen
  // marks that share a style share one path.
  private detail = new Map<string, string[]>();
  private ink: string[] = [];
  readonly strokes: string[] = [];
  private readonly rand: () => number;

  constructor(
    readonly width: number,
    readonly height: number,
    seed: number,
    /** World x at the left edge and world y (or z) at the bottom edge. */
    private readonly left = -width / 2,
    private readonly bottom = 0,
    private readonly flipY = true,
  ) {
    this.rand = seeded(seed);
  }

  private xy([x, y]: P): P {
    const sx = (x - this.left) * 100;
    const sy = this.flipY ? (this.height - (y - this.bottom)) * 100 : (y - this.bottom) * 100;
    return [sx, sy];
  }

  private n(v: number) {
    return v.toFixed(1);
  }

  /** A pen line: short quadratic runs that wander a few millimetres off the true edge. */
  private pen(points: P[], wobble = 0.007): string {
    const out: string[] = [];
    let previous = this.xy(points[0]);
    out.push(`M${this.n(previous[0])} ${this.n(previous[1])}`);
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const length = Math.hypot(bx - ax, by - ay);
      const pieces = Math.max(1, Math.round(length / 0.28));
      for (let p = 1; p <= pieces; p++) {
        const t = p / pieces;
        const m = (p - 0.5) / pieces;
        const nx = length ? -(by - ay) / length : 0;
        const ny = length ? (bx - ax) / length : 0;
        const bow = (this.rand() - 0.5) * 2 * wobble;
        const c = this.xy([ax + (bx - ax) * m + nx * bow, ay + (by - ay) * m + ny * bow]);
        const e = this.xy([ax + (bx - ax) * t, ay + (by - ay) * t]);
        out.push(`Q${this.n(c[0])} ${this.n(c[1])} ${this.n(e[0])} ${this.n(e[1])}`);
        previous = e;
      }
    }
    return out.join(" ");
  }

  private closed(points: P[]) {
    return `M${points.map((p) => this.xy(p).map((v) => this.n(v)).join(" ")).join(" L")} Z`;
  }

  private mark(style: string, d: string) {
    const marks = this.detail.get(style);
    if (marks) marks.push(d);
    else this.detail.set(style, [d]);
  }

  private oval([x, y]: P, rx: number, ry: number) {
    const [cx, cy] = this.xy([x, y]);
    const [a, b] = [this.n(rx * 100), this.n(ry * 100)];
    const turn = (to: number) => `A${a} ${b} 0 1 1 ${this.n(to)} ${this.n(cy)}`;
    return `M${this.n(cx - rx * 100)} ${this.n(cy)} ${turn(cx + rx * 100)} ${turn(cx - rx * 100)} Z`;
  }

  /** Cut paper: the opaque silhouette that hides whatever stands behind. */
  card(points: P[], tone = PAPER) {
    this.paper.push(`<path d="${this.closed(points)}" fill="${tone}"/>`);
  }

  tint(points: P[], color: string, opacity = 0.42) {
    const jitter = points.map(([x, y]): P => [x + (this.rand() - 0.5) * 0.03, y + (this.rand() - 0.5) * 0.03]);
    this.wash.push(`<path d="${this.closed(jitter)}" fill="${color}" fill-opacity="${opacity}"/>`);
  }

  dot(at: P, r: number, color = INK, opacity = 1) {
    this.mark(`fill="${color}" fill-opacity="${opacity}"`, this.oval(at, r, r));
  }

  blot(at: P, rx: number, ry: number, color: string, opacity = 0.35) {
    this.wash.push(`<path d="${this.oval(at, rx, ry)}" fill="${color}" fill-opacity="${opacity}"/>`);
  }

  line(points: P[], weight = 1.1, color = INK) {
    this.mark(`fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round"`, this.pen(points, 0.005));
  }

  /** A long outline that draws itself on in Act 1. */
  stroke(points: P[], weight = 2.4, color = INK) {
    const id = `ink${this.strokes.length + 1}`;
    this.strokes.push(id);
    this.ink.push(
      `<path id="${id}" d="${this.pen(points)}" fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  hatch(x0: number, x1: number, y0: number, y1: number, step = 0.06, weight = 0.7) {
    for (let y = y0 + step / 2; y < y1; y += step) {
      const inset = this.rand() * 0.04;
      this.line([[x0 + inset, y], [x1 - inset, y + step * 0.45]], weight);
    }
  }

  drawing(): Drawing {
    const w = Math.round(this.width * 100);
    const h = Math.round(this.height * 100);
    const marks = [...this.detail].map(([style, d]) => `<path ${style} d="${d.join(" ")}"/>`);
    const groups = [
      ["paper", this.paper],
      ["wash", this.wash],
      ["detail", marks],
    ] as const;
    const body = groups.map(([id, items]) => (items.length ? `<g id="${id}">${items.join("")}</g>` : "")).join("");
    return {
      src: `<svg viewBox="0 0 ${w} ${h}">${body}${this.ink.join("")}</svg>`,
      width: this.width,
      strokes: this.strokes,
    };
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [
  [x0, y0],
  [x0, y1],
  [x1, y1],
  [x1, y0],
];

const arc = (cx: number, cy: number, r: number, from = Math.PI, to = 0, steps = 24): P[] =>
  Array.from({ length: steps + 1 }, (_, i): P => {
    const a = from + ((to - from) * i) / steps;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });

/** A pointed or round-headed window outline. */
const window_ = (x: number, y: number, w: number, h: number): P[] => [
  [x - w / 2, y],
  [x - w / 2, y + h - w / 2],
  ...arc(x, y + h - w / 2, w / 2, Math.PI, 0, 8).slice(1),
  [x + w / 2, y],
  [x - w / 2, y],
];

const cypressOutline = (x: number, s: number): P[] => {
  const half: P[] = [
    [0.05, 0],
    [0.05, 0.16],
    [0.19, 0.34],
    [0.24, 0.72],
    [0.18, 1.3],
    [0.08, 1.74],
    [0, 1.96],
  ];
  return [...half.map(([r, y]): P => [x - r * s, y * s]), ...half.reverse().map(([r, y]): P => [x + r * s, y * s])];
};

/** The stone gate, iron leaves, garden walls, ivy and lantern posts. */
export function frontDrawing(): Drawing {
  const s = new Sheet(5.9, 2.4, 11);
  const inner = GATE.opening / 2;
  const outer = inner + GATE.pierWidth;
  const ringOut = inner + GATE.archWidth;

  for (const side of [-1, 1]) {
    const a = side * outer;
    const b = side * GATE.wallReach;
    s.card(rect(Math.min(a, b), 0, Math.max(a, b), GATE.wallHeight));
    s.card(rect(Math.min(a, b), GATE.wallHeight, Math.max(a, b), GATE.wallHeight + 0.07), PAPER_SHADE);
    s.tint(rect(Math.min(a, b), 0, Math.max(a, b), GATE.wallHeight), STONE_WASH, 0.55);
    for (let row = 0; row < 3; row++) {
      const y = (row + 1) * (GATE.wallHeight / 3);
      s.line([[a, y], [b, y]], 0.8);
      for (let x = outer + (row % 2 ? 0.14 : 0.3); x < GATE.wallReach - 0.05; x += 0.32) {
        s.line([[side * x, y - GATE.wallHeight / 3], [side * x, y]], 0.8);
      }
    }

    const p0 = side < 0 ? -outer : inner;
    s.card(rect(p0, 0, p0 + GATE.pierWidth, GATE.pierHeight));
    s.tint(rect(p0, 0, p0 + GATE.pierWidth, GATE.pierHeight), STONE_WASH, 0.6);
    for (let y = 0.29; y < GATE.pierHeight; y += 0.29) s.line([[p0, y], [p0 + GATE.pierWidth, y]], 1);
    s.hatch(side < 0 ? p0 + GATE.pierWidth - 0.12 : p0, side < 0 ? p0 + GATE.pierWidth : p0 + 0.12, 0.02, GATE.pierHeight - 0.05);
    s.card(rect(p0 - 0.05, GATE.pierHeight, p0 + GATE.pierWidth + 0.05, GATE.pierHeight + 0.1), PAPER_SHADE);
    s.stroke([
      [p0, 0],
      [p0, GATE.pierHeight],
      [p0 - 0.05, GATE.pierHeight],
      [p0 - 0.05, GATE.pierHeight + 0.1],
      [p0 + GATE.pierWidth + 0.05, GATE.pierHeight + 0.1],
      [p0 + GATE.pierWidth + 0.05, GATE.pierHeight],
      [p0 + GATE.pierWidth, GATE.pierHeight],
      [p0 + GATE.pierWidth, 0],
    ]);
  }

  const ring: P[] = [...arc(0, GATE.spring, ringOut), ...arc(0, GATE.spring, inner, 0, Math.PI)];
  s.card(ring);
  s.tint(ring, STONE_WASH, 0.65);
  for (let i = 1; i < 13; i++) {
    const a = Math.PI - (i / 13) * Math.PI;
    s.line([[Math.cos(a) * inner, GATE.spring + Math.sin(a) * inner], [Math.cos(a) * ringOut, GATE.spring + Math.sin(a) * ringOut]], 1.1);
  }
  s.stroke(arc(0, GATE.spring, ringOut, Math.PI, 0, 36), 2.6);
  s.stroke(arc(0, GATE.spring, inner, 0, Math.PI, 36), 2);

  for (let i = -5; i <= 5; i++) {
    const x = i * 0.14;
    const top = GATE.spring + Math.sqrt(Math.max(0, inner * inner - x * x)) - 0.2 - Math.abs(i % 2) * 0.08;
    s.line([[x, 0.04], [x, top]], i === 0 ? 2 : 1.3);
    s.dot([x, top + 0.02], 0.018);
  }
  s.line([[-inner + 0.04, 0.32], [inner - 0.04, 0.32]], 1.4);
  s.line([[-inner + 0.04, 1.02], [inner - 0.04, 1.02]], 1.4);
  for (const side of [-1, 1]) s.line(arc(side * 0.28, 0.66, 0.13, -Math.PI / 2, Math.PI * 1.4, 20), 1);

  const rand = seeded(23);
  for (let i = 0; i < 70; i++) {
    const t = rand();
    const a = Math.PI - t * 1.9;
    const r = ringOut + (rand() - 0.55) * 0.16;
    const x = t < 0.35 ? -outer + rand() * 0.16 : Math.cos(a) * r;
    const y = t < 0.35 ? 0.3 + rand() * 1.2 : GATE.spring + Math.sin(a) * r;
    s.blot([x, y], 0.04 + rand() * 0.02, 0.028, LEAF_WASH, 0.75);
    if (i % 3 === 0) s.line([[x - 0.035, y], [x + 0.02, y + 0.03], [x + 0.035, y - 0.01]], 0.8);
  }

  for (const [x, z, h] of POSTS) {
    if (z < 0) continue;
    s.line([[x, 0], [x, h + 0.14]], 2);
    s.line(arc(x + (x < 0 ? 0.1 : -0.1), h + 0.14, 0.1), 1.4);
    const lx = x + (x < 0 ? 0.2 : -0.2);
    const lantern: P[] = [[lx - 0.08, h - 0.04], [lx - 0.06, h - 0.24], [lx + 0.06, h - 0.24], [lx + 0.08, h - 0.04]];
    s.card(lantern);
    s.tint(lantern, AMBER_WASH, 0.8);
    s.line([...lantern, lantern[0]], 1.2);
    s.line([[lx - 0.1, h - 0.04], [lx, h + 0.06], [lx + 0.1, h - 0.04]], 1.3);
    s.line([[lx, h + 0.06], [lx, h + 0.14]], 1);
  }
  return s.drawing();
}

function stem(s: Sheet, r: number, y0: number, y1: number) {
  const outline = rect(-r, y0, r, y1);
  s.card(outline);
  s.tint(outline, STONE_WASH, 0.6);
  s.line([[-r, y0], [-r * 0.7, (y0 + y1) / 2], [-r, y1]], 1.2);
  s.line([[r, y0], [r * 0.7, (y0 + y1) / 2], [r, y1]], 1.2);
}

/** Terrace steps, the tiered fountain and the cypresses. */
export function midDrawing(): Drawing {
  const s = new Sheet(5.9, 2.05, 17);
  for (const [x, , size] of CYPRESSES) {
    const outline = cypressOutline(x, size);
    s.card(outline, LEAF_ON_PAPER);
    for (let y = 0.4; y < 1.6; y += 0.14) s.line([[x - 0.1 * size, y * size], [x + 0.03 * size, (y + 0.12) * size]], 0.8);
    s.line(outline, 1.6);
  }

  for (let i = 0; i < 3; i++) {
    const half = 1.18 - i * 0.15;
    const y = i * 0.085;
    s.card(rect(-half, y, half, y + 0.085), i % 2 ? PAPER : PAPER_SHADE);
    s.line([...rect(-half, y, half, y + 0.085), [-half, y]], 1.1);
  }

  const { basin, middle, top, middleY, topY } = FOUNTAIN;
  const wall: P[] = [[-basin, 0.3], [-basin + 0.09, 0.02], [basin - 0.09, 0.02], [basin, 0.3]];
  s.card(wall);
  s.tint(wall, STONE_WASH, 0.7);
  s.card(rect(-basin - 0.04, 0.3, basin + 0.04, 0.37), PAPER_SHADE);
  for (let x = -0.6; x <= 0.6; x += 0.3) s.line(window_(x, 0.07, 0.16, 0.17), 0.9);
  stem(s, 0.09, 0.37, middleY - 0.1);
  for (const [r, y] of [[middle, middleY], [top, topY]] as const) {
    const bowl: P[] = [[-r, y], ...arc(0, y, r, Math.PI, Math.PI * 2, 18).map(([x, v]): P => [x, y + (v - y) * 0.34]), [r, y]];
    s.card(bowl);
    s.tint(bowl, STONE_WASH, 0.7);
    s.line([[-r, y], [r, y]], 1.4);
  }
  stem(s, 0.055, middleY, topY - 0.05);
  stem(s, 0.03, topY, topY + 0.2);
  s.dot([0, topY + 0.24], 0.05);
  for (const side of [-1, 1]) {
    for (const [r, y, drop] of [[0.2, topY, 0.4], [0.4, middleY, 0.28]] as const) {
      const jet: P[] = Array.from({ length: 9 }, (_, i): P => {
        const t = i / 8;
        return [side * (r * 0.8 + t * 0.2), y + Math.sin(t * Math.PI) * 0.09 - t * t * drop];
      });
      s.line(jet, 1.6, SLATE_WASH);
    }
  }
  s.blot([0, 0.36], basin * 0.95, 0.04, SLATE_WASH, 0.6);

  s.stroke([[-basin - 0.04, 0.37], [-basin - 0.04, 0.3], [-basin, 0.3], [-basin + 0.09, 0.02], [basin - 0.09, 0.02], [basin, 0.3], [basin + 0.04, 0.3], [basin + 0.04, 0.37], [-basin - 0.04, 0.37]]);
  s.stroke([[-middle, middleY], ...arc(0, middleY, middle, Math.PI, Math.PI * 2, 20).map(([x, v]): P => [x, middleY + (v - middleY) * 0.34]), [-middle, middleY]], 2);
  s.stroke([[-top, topY], ...arc(0, topY, top, Math.PI, Math.PI * 2, 14).map(([x, v]): P => [x, topY + (v - topY) * 0.34]), [-top, topY]], 1.8);
  return s.drawing();
}

/** The two turrets, the back hall and the little bridge between them. */
export function backDrawing(): Drawing {
  const s = new Sheet(5.0, 3.95, 29);
  const { x: tx, radius, height, roof } = TURRET;

  const half = HALL.width / 2;
  s.card(rect(-half, 0, half, HALL.height));
  s.tint(rect(-half, 0, half, HALL.height), STONE_WASH, 0.5);
  const gable: P[] = [[-half - 0.1, HALL.height], [0, HALL.height + 0.62], [half + 0.1, HALL.height]];
  s.card(gable);
  s.tint(gable, SLATE_WASH, 0.75);
  for (let y = HALL.height + 0.1; y < HALL.height + 0.5; y += 0.09) {
    const w = (half + 0.1) * (1 - (y - HALL.height) / 0.62);
    s.line([[-w, y], [w, y]], 0.7);
  }
  const door = window_(0, 0.06, 0.5, 0.78);
  s.tint(door, TERRA_WASH, 0.75);
  s.line(door, 2);
  s.line([[0, 0.07], [0, 0.83]], 1);
  for (const x of [-0.72, 0.72]) {
    const w = window_(x, 0.62, 0.3, 0.5);
    s.tint(w, AMBER_WASH, 0.85);
    s.line(w, 1.6);
    s.line([[x, 0.62], [x, 1.12]], 0.8);
    s.line([[x - 0.15, 0.84], [x + 0.15, 0.84]], 0.8);
  }

  const deck = 1.74;
  const inner = tx - radius + 0.02;
  const span = Math.acos(inner / 1.5);
  s.card([...arc(0, 0.2, 1.5, Math.PI - span, span, 20), [inner, deck], [-inner, deck]]);
  s.card(rect(-inner, deck, inner, deck + 0.09), PAPER_SHADE);
  s.line(arc(0, 0.2, 1.5, Math.PI - span, span, 24), 1.8);
  for (let x = -inner + 0.14; x < inner; x += 0.2) s.line([[x, deck + 0.09], [x, deck + 0.27]], 1);
  s.line([[-inner, deck + 0.27], [inner, deck + 0.27]], 1.6);

  for (const side of [-1, 1]) {
    const x = side * tx;
    const body = rect(x - radius, 0, x + radius, height);
    s.card(body);
    s.tint(body, STONE_WASH, 0.55);
    s.hatch(x + radius - 0.14, x + radius, 0.05, height - 0.05);
    for (const y of [0.16, 1.02, height - 0.16]) s.line([[x - radius - 0.04, y], [x + radius + 0.04, y]], 1.4);
    const cone: P[] = [
      [x - radius - 0.17, height - 0.06],
      [x - radius * 0.72, height + roof * 0.34],
      [x, height + roof],
      [x + radius * 0.72, height + roof * 0.34],
      [x + radius + 0.17, height - 0.06],
    ];
    s.card(cone);
    s.tint(cone, SLATE_WASH, 0.82);
    for (let k = 1; k < 6; k++) {
      const y = height + (roof * k) / 7;
      const w = (radius + 0.12) * (1 - k / 7.4);
      for (let u = -w; u < w - 0.02; u += 0.14) s.line(arc(x + u + 0.07, y + 0.03, 0.07, Math.PI, Math.PI * 2, 6), 0.8);
    }
    for (const [wx, wy] of [[0, 1.3], [-0.16, 0.42], [0.16, 0.42]] as const) {
      const w = window_(x + wx, wy, wx ? 0.16 : 0.24, wx ? 0.3 : 0.42);
      s.tint(w, AMBER_WASH, 0.85);
      s.line(w, 1.4);
    }
    s.line([[x, height + roof], [x, height + roof + 0.34]], 1.6);
    const flag: P[] = [[x, height + roof + 0.34], [x + side * 0.4, height + roof + 0.27], [x, height + roof + 0.18]];
    s.card(flag);
    s.tint(flag, TERRA_WASH, 0.9);
    s.line(flag, 1.2);
    s.stroke([[x - radius, 0], [x - radius, height - 0.06], ...cone, [x + radius, height - 0.06], [x + radius, 0]], 2.5);
  }
  s.stroke([[-half, 0], [-half, HALL.height], [-half - 0.1, HALL.height], [0, HALL.height + 0.62], [half + 0.1, HALL.height], [half, HALL.height], [half, 0]], 2);
  return s.drawing();
}

/** Distant spires and stars, drawn lighter for air between them and the court. */
export function farDrawing(): Drawing {
  const s = new Sheet(6.2, 3.85, 41);
  const pale = "#6d5c50";
  for (const [x, h, r] of SPIRES) {
    const body = rect(x - r, 0, x + r, h * 0.68);
    const roof: P[] = [[x - r - 0.08, h * 0.68], [x, h], [x + r + 0.08, h * 0.68]];
    s.card(body, PAPER_SHADE);
    s.card(roof, PAPER_SHADE);
    s.tint(body, SLATE_WASH, 0.22);
    s.tint(roof, SLATE_WASH, 0.55);
    for (const y of [h * 0.34, h * 0.52]) {
      s.tint(window_(x, y, 0.09, 0.18), AMBER_WASH, 0.9);
      s.line(window_(x, y, 0.09, 0.18), 1, pale);
    }
    s.line([[x, h], [x, h + 0.16]], 1.1, pale);
    s.stroke([[x - r, 0], [x - r, h * 0.68], ...roof, [x + r, h * 0.68], [x + r, 0]], 1.9, pale);
  }
  const hills: P[] = [[-3.1, 0], [-3.1, 0.5], [-2.2, 0.95], [-1.3, 0.55], [-0.2, 1.05], [1.0, 0.6], [1.9, 1.0], [3.1, 0.55], [3.1, 0]];
  s.tint(hills, SLATE_WASH, 0.2);
  s.stroke(hills.slice(1, -1), 1.4, pale);
  return s.drawing();
}

/** A crescent moon with its pen rings. */
export function moonDrawing(radius: number): Drawing {
  const size = radius * 3.4;
  const s = new Sheet(size, size, 43, -size / 2, -size / 2);
  const crescent: P[] = [
    ...arc(0, 0, radius, Math.PI * 0.42, Math.PI * 1.68, 28),
    ...arc(radius * 0.52, radius * 0.16, radius * 0.86, Math.PI * 1.55, Math.PI * 0.58, 24),
  ];
  s.card(crescent, "#f6dfa4");
  s.tint(crescent, AMBER_WASH, 0.35);
  for (const [x, y] of [[0.72, 0.58], [-0.3, 1.25], [1.15, -0.45], [-1.2, -0.3]] as const) {
    const cx = x * radius;
    const cy = y * radius;
    s.line([[cx - 0.06, cy], [cx + 0.06, cy]], 1.2);
    s.line([[cx, cy - 0.06], [cx, cy + 0.06]], 1.2);
  }
  s.stroke([...crescent, crescent[0]], 2.2);
  return s.drawing();
}

/** Borders, corner flourishes and page numbers, drawn flat across both pages. */
export function spreadDrawing(): Drawing {
  const w = BOOK.width;
  const d = BOOK.depth;
  const s = new Sheet(w, d, 53, -w / 2, -d / 2, false);
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -w / 2 + 0.16 : 0.16;
    const x1 = side < 0 ? -0.16 : w / 2 - 0.16;
    const z0 = -d / 2 + 0.16;
    const z1 = d / 2 - 0.16;
    s.stroke([[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]], 1.8);
    s.line([[x0 + 0.06, z0 + 0.06], [x1 - 0.06, z0 + 0.06], [x1 - 0.06, z1 - 0.06], [x0 + 0.06, z1 - 0.06], [x0 + 0.06, z0 + 0.06]], 0.8);
    for (const [cx, cz, sx, sz] of [[x0, z0, 1, 1], [x1, z0, -1, 1], [x1, z1, -1, -1], [x0, z1, 1, -1]] as const) {
      const curl: P[] = Array.from({ length: 30 }, (_, i): P => {
        const t = i / 29;
        const a = t * Math.PI * 2.3;
        const r = 0.19 * (1 - t * 0.78);
        return [cx + sx * (0.24 - Math.cos(a) * r), cz + sz * (0.24 - Math.sin(a) * r)];
      });
      s.line(curl, 1.2);
      s.line([[cx + sx * 0.12, cz + sz * 0.3], [cx + sx * 0.13, cz + sz * 0.55], [cx + sx * 0.09, cz + sz * 0.72]], 1);
      s.line([[cx + sx * 0.3, cz + sz * 0.12], [cx + sx * 0.55, cz + sz * 0.13], [cx + sx * 0.72, cz + sz * 0.09]], 1);
      s.dot([cx + sx * 0.82, cz + sz * 0.11], 0.016);
      s.dot([cx + sx * 0.11, cz + sz * 0.82], 0.016);
    }
    const mid = (x0 + x1) / 2;
    s.line([[mid - 0.32, z1 - 0.2], [mid - 0.1, z1 - 0.22]], 0.9);
    s.line([[mid + 0.1, z1 - 0.22], [mid + 0.32, z1 - 0.2]], 0.9);
    s.dot([mid, z1 - 0.21], 0.028, TERRA_WASH);
  }
  s.blot([-2.75, -1.45], 0.75, 0.36, AMBER_WASH, 0.12);
  s.blot([2.7, -1.5], 0.85, 0.5, SLATE_WASH, 0.14);
  s.blot([0, 1.2], 3.0, 1.0, STONE_WASH, 0.14);
  return s.drawing();
}

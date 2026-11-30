/** Round, north-up minimap: city layer pre-rendered once, live dots on top. */
import { ROAD, SIZE } from "./city";
import type { Game } from "./game";
import { Police } from "./police";

export const SCALE = 1.1; // pixels per metre at 200 px
export const PAD = 40;

/** Zoom factor: the map zooms out (k < 1) as the player speeds up, down to 1/1.6. */
export function mapZoom(vx: number, vz: number): number {
  return 1 / (1 + Math.min(0.6, Math.hypot(vx, vz) / 50));
}

/** Pixel offset from the map center of world point (x, z), north-up, centred on (cx, cz). */
export function project(cx: number, cz: number, x: number, z: number, zoom: number): [number, number] {
  return [(x - cx) * SCALE * zoom, (z - cz) * SCALE * zoom];
}

/** Clamp an offset to a circle of `radius` px; `rim` is true when it had to be pulled in. */
export function clampToRim(dx: number, dz: number, radius: number): { x: number; z: number; rim: boolean } {
  const r = Math.hypot(dx, dz);
  if (r <= radius) return { x: dx, z: dz, rim: false };
  return { x: (dx * radius) / r, z: (dz * radius) / r, rim: true };
}

/** Canvas rotation for the player arrow (drawn pointing up) at heading h, where forward is (sin h, cos h). */
export function arrowRotation(h: number): number {
  return Math.PI - h;
}

export class Minimap {
  private base: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly game: Game,
  ) {
    this.ctx = canvas.getContext("2d")!;
    canvas.style.display = "block";
    const size = Math.ceil((SIZE + PAD * 2) * SCALE);
    this.base = document.createElement("canvas");
    this.base.width = this.base.height = size;
    const b = this.base.getContext("2d")!;
    const m = (v: number) => (v + PAD) * SCALE;
    b.fillStyle = "#0b1e3a";
    b.fillRect(0, 0, size, size);
    b.fillStyle = "#2b2f3c";
    b.fillRect(m(-ROAD / 2), m(-ROAD / 2), (SIZE + ROAD) * SCALE, (SIZE + ROAD) * SCALE);
    for (const bl of game.city.blocks) {
      b.fillStyle = bl.kind === "park" ? "#2f6b3a" : bl.kind === "plaza" ? "#5a4f66" : "#4a4e5c";
      b.fillRect(m(bl.outer.x0), m(bl.outer.z0), (bl.outer.x1 - bl.outer.x0) * SCALE, (bl.outer.z1 - bl.outer.z0) * SCALE);
    }
    for (const bd of game.city.buildings) {
      const t = Math.min(1, bd.h / 30);
      b.fillStyle = `rgb(${120 + t * 70}, ${124 + t * 66}, ${140 + t * 60})`;
      b.fillRect(m(bd.x0), m(bd.z0), (bd.x1 - bd.x0) * SCALE, (bd.z1 - bd.z0) * SCALE);
    }
  }

  draw(): void {
    const g = this.game;
    const c = this.ctx;
    const w = this.canvas.width;
    const h = g.hero;
    const k = mapZoom(h.vx, h.vz);
    c.save();
    c.clearRect(0, 0, w, w);
    c.beginPath();
    c.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
    c.clip();
    c.translate(w / 2, w / 2);
    c.scale(k, k);
    c.drawImage(this.base, -(h.x + PAD) * SCALE, -(h.z + PAD) * SCALE);
    const dot = (x: number, z: number, r: number, color: string) => {
      c.fillStyle = color;
      c.beginPath();
      c.arc((x - h.x) * SCALE, (z - h.z) * SCALE, r / k, 0, Math.PI * 2);
      c.fill();
    };
    const ringing = !g.missions.job;
    g.city.booths.forEach(([x, z], i) => {
      if (ringing && g.tick >= g.missions.ringsAt[i]) dot(x, z, 4.5, g.tick % 40 < 20 ? "#22e6ff" : "#0d8aa0");
    });
    for (const car of g.cars) {
      if (!car.active || car === h.car) continue;
      if (car.police) dot(car.x, car.z, 3.4, Police.flash(g.tick, car.id) ? "#2a6bff" : "#ff1a3c");
      else dot(car.x, car.z, 1.8, "#c8ccd8");
    }
    const t = g.missions.target;
    c.restore();
    if (t) {
      // Target: a dot if it fits, else a chevron on the rim.
      const [dx, dz] = project(h.x, h.z, t[0], t[1], k);
      const p = clampToRim(dx, dz, w / 2 - 10);
      c.fillStyle = "#3dff8b";
      c.beginPath();
      c.arc(w / 2 + p.x, w / 2 + p.z, p.rim ? 7 : 6, 0, Math.PI * 2);
      c.fill();
    }
    // The player: an arrow along the heading.
    c.save();
    c.translate(w / 2, w / 2);
    c.rotate(arrowRotation(h.h));
    c.fillStyle = "#ffd21f";
    c.strokeStyle = "#000";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, -9);
    c.lineTo(7, 7);
    c.lineTo(0, 3);
    c.lineTo(-7, 7);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
  }
}

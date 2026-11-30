/** Turns game state into node transforms and a camera, once per rendered frame. */
import type { Game, Walker } from "./game";
import type { Car } from "./physics";

const DEG = 180 / Math.PI;

/** Where transforms go: the live player (runtime overrides) or a replay recorder (timeline keyframes). */
export interface Sink {
  set(id: string, px: number, py: number, pz: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number): void;
  hide(id: string): void;
  camera(position: [number, number, number], target: [number, number, number], fov: number): void;
  flush(): void;
}

export class View {
  private hidden = new Set<string>();
  private frame = 0;

  constructor(
    private readonly sink: Sink,
    private readonly game: Game,
  ) {}

  draw(): void {
    const g = this.game;
    this.frame++;
    for (const c of g.cars) {
      if (!c.active) {
        this.hideOnce(c.rig);
        continue;
      }
      this.hidden.delete(c.rig);
      this.car(c);
    }
    const hero = g.hero;
    if (hero.state === "driving") this.hideOnce("me");
    else {
      this.hidden.delete("me");
      this.walker("me", hero);
    }
    this.sink.flush();
    const cam = g.cam;
    const s = cam.shake * cam.shake * 1.6;
    const jx = s ? Math.sin(g.tick * 1.7) * s : 0;
    const jz = s ? Math.cos(g.tick * 2.3) * s : 0;
    this.sink.camera([cam.x + jx, cam.height, cam.z + cam.height * 0.2 + jz], [cam.x + jx * 0.5, 0, cam.z + jz * 0.5], 50);
  }

  private hideOnce(id: string) {
    if (this.hidden.has(id)) return;
    this.hidden.add(id);
    this.sink.hide(id);
  }

  private car(c: Car) {
    this.sink.set(c.rig, c.x, 0, c.z, 0, c.h * DEG, c.roll);
  }

  walker(id: string, w: Walker) {
    const r = this.sink;
    r.set(id, w.x, 0, w.z, 0, w.h * DEG, 0);
    const swing = Math.sin(w.phase) * Math.min(1, Math.hypot(w.vx, w.vz) / 3) * 38;
    r.set(`${id}_hipL`, 0.16, 0.86, 0, swing, 0, 0);
    r.set(`${id}_hipR`, -0.16, 0.86, 0, -swing, 0, 0);
  }
}

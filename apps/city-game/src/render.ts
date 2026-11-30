/** Turns game state into node transforms and a camera, once per rendered frame. */
import type { Game, Walker } from "./game";
import type { Car } from "./physics";
import { groundY } from "./city";
import { Police } from "./police";
import { POOLS } from "./scene";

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
  private carY = new Map<string, number>();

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
    for (const p of g.peds.list) {
      if (p.state === "gone") {
        this.hideOnce(p.rig);
        continue;
      }
      this.hidden.delete(p.rig);
      if (p.state === "dead") {
        this.sink.set(p.rig, p.x, groundY(p.x, p.z) + 0.2, p.z, -90, p.h * DEG, 0);
        this.sink.set(`${p.rig}_hipL`, 0.16, 0.86, 0);
        this.sink.set(`${p.rig}_hipR`, -0.16, 0.86, 0);
      } else this.walker(p.rig, p);
    }
    for (let i = 0; i < POOLS.splats; i++) {
      const s = g.splats[i];
      const id = `splat${i}`;
      if (!s) continue;
      const grow = Math.min(1, (g.tick - s.tick) / 40);
      const fade = g.tick - s.tick > 60 * 14 ? 0 : 1;
      this.sink.set(id, s.x, groundY(s.x, s.z) + 0.03, s.z, 0, s.h * DEG, 0, (0.6 + grow) * fade, 1, (0.6 + grow) * fade);
    }
    this.effects();
    // Mission marker and ringing booths.
    const t = g.missions.target;
    if (t) {
      this.hidden.delete("marker0");
      const pulse = 1 + Math.sin(g.tick * 0.12) * 0.12;
      this.sink.set("marker0", t[0], groundY(t[0], t[1]), t[1], 0, (g.tick * 2) % 360, 0, pulse, 1, pulse);
    } else this.hideOnce("marker0");
    g.city.booths.forEach(([x, z], i) => {
      const id = `booth${i}_ring`;
      const ringing = !g.missions.job && g.tick >= g.missions.ringsAt[i];
      if (!ringing) return this.hideOnce(id);
      this.hidden.delete(id);
      const k = 0.6 + ((g.tick % 50) / 50) * 1.1;
      this.sink.set(id, x, 0.3, z, 0, 0, 0, 4 * k, 0.03, 4 * k);
    });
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

  private effects() {
    const g = this.game;
    const fx = g.fx;
    for (let i = 0; i < POOLS.skids; i++) {
      const s = fx.skids[i];
      if (!s) continue;
      // Marks fade out (shrink to nothing) after 20 s.
      const age = g.tick - s.tick;
      const k = age > 60 * 20 ? 0 : 1;
      this.sink.set(`skid${i}`, s.x, groundY(s.x, s.z) + 0.02, s.z, 0, s.h * DEG, 0, k, 1, k);
    }
    for (let i = 0; i < POOLS.sparks; i++) {
      const p = fx.sparks[i];
      const id = `spark${i}`;
      if (!p) {
        this.hideOnce(id);
        continue;
      }
      this.hidden.delete(id);
      const k = p.size * (1 - p.age / p.life);
      const sp = Math.hypot(p.vx, p.vy, p.vz);
      this.sink.set(id, p.x, p.y, p.z, Math.atan2(p.vy, Math.hypot(p.vx, p.vz)) * -DEG, Math.atan2(p.vx, p.vz) * DEG, 0, k, k, k * (1 + sp * 0.12));
    }
    for (let i = 0; i < POOLS.smoke; i++) {
      const p = fx.smoke[i];
      const id = `smoke${i}`;
      if (!p) {
        this.hideOnce(id);
        continue;
      }
      this.hidden.delete(id);
      const t = p.age / p.life;
      const k = p.size * (0.4 + t * 1.4) * (t > 0.8 ? (1 - t) * 5 : 1);
      this.sink.set(id, p.x, p.y, p.z, 0, 0, 0, k, k * 0.8, k);
    }
    // Fires on cars that blew up in the last 12 s.
    let f = 0;
    for (const c of g.cars) {
      if (f >= POOLS.fires) break;
      if (!c.active || !c.wrecked || g.tick - c.wrecked > 60 * 12) continue;
      const id = `fire${f++}`;
      this.hidden.delete(id);
      const fl = 0.85 + Math.sin(g.tick * 0.9 + c.id) * 0.12 + Math.sin(g.tick * 2.3 + c.id * 3) * 0.08;
      this.sink.set(id, c.x, groundY(c.x, c.z) + 0.6, c.z, 0, (g.tick * 3) % 360, 0, fl, fl * 1.1, fl);
    }
    for (; f < POOLS.fires; f++) this.hideOnce(`fire${f}`);
  }

  private hideOnce(id: string) {
    if (this.hidden.has(id)) return;
    this.hidden.add(id);
    this.sink.hide(id);
  }

  private car(c: Car) {
    // Hop up on the curb smoothly.
    const y = groundY(c.x, c.z);
    const prev = this.carY.get(c.rig) ?? y;
    const cy = prev + (y - prev) * 0.35;
    this.carY.set(c.rig, cy);
    if (c.wrecked) {
      // Burnt out: sat down on its rims, skewed.
      this.sink.set(c.rig, c.x, cy - 0.25, c.z, 2.5, c.h * DEG, 5, 1.02, 0.85, 0.97);
    } else this.sink.set(c.rig, c.x, cy, c.z, 0, c.h * DEG, c.roll);
    if (c.police) {
      const chasing = this.game.police.stars > 0 && !c.wrecked;
      const f = Police.flash(this.game.tick, c.id);
      const r = chasing ? (f === 0 ? 1 : 0.15) : c.wrecked ? 0 : 1;
      const b = chasing ? (f === 1 ? 1 : 0.15) : c.wrecked ? 0 : 1;
      this.sink.set(`${c.rig}_sr`, 0.45, 1.58, -0.3, 0, 0, 0, 0.7 * r, 0.2 * r, 0.4 * r);
      this.sink.set(`${c.rig}_sb`, -0.45, 1.58, -0.3, 0, 0, 0, 0.7 * b, 0.2 * b, 0.4 * b);
    }
  }

  walker(id: string, w: Walker) {
    const r = this.sink;
    r.set(id, w.x, groundY(w.x, w.z), w.z, 0, w.h * DEG, 0);
    const swing = Math.sin(w.phase) * Math.min(1, Math.hypot(w.vx, w.vz) / 3) * 38;
    r.set(`${id}_hipL`, 0.16, 0.86, 0, swing, 0, 0);
    r.set(`${id}_hipR`, -0.16, 0.86, 0, -swing, 0, 0);
  }
}

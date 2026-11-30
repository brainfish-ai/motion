/**
 * Scripted play for captures and tests: a list of steps (walk to, enter,
 * drive through waypoints, wait) turned into per-tick input by a tiny
 * steering controller. Deterministic, because it only reads game state.
 */
import type { Game } from "./game";
import { BRAKE, ENTER, RUN, type Sample } from "./input";
import { forwardSpeed } from "./physics";
import { roadRoute } from "./routing";

export type Step =
  | { walk: [number, number]; run?: boolean }
  | { enter: true }
  | { exit: true }
  | { drive: [number, number][]; speed?: number; drift?: boolean; reach?: number }
  | { wait: number }
  /** Walk up to the nearest moving AI car and take it. */
  | { hijack: true }
  /** Demo setup: start with this much heat (wanted level). */
  | { heat: number }
  /** Demo setup: the player's car is already beaten up (smokes, blows sooner). */
  | { health: number }
  /** Hold the brakes and sit still. */
  | { stop: number }
  /** Play the current job to the end: drive the road grid to each target. */
  | { job: true; speed?: number };

const NONE: Sample = { buttons: 0, x: 0, y: 0 };

export function autopilot(game: Game, steps: Step[]): (tick: number) => Sample {
  let i = 0;
  let wp = 0;
  let since = 0;
  let tapped = false;
  let path: [number, number][] = [];
  let pathFor = -1;
  let stuck = 0;
  let backing = 0;
  return () => {
    const s = steps[i];
    if (!s) return NONE;
    since++;
    const next = () => {
      i++;
      wp = 0;
      since = 0;
      tapped = false;
    };
    const h = game.hero;
    if ("wait" in s) {
      if (since >= s.wait) next();
      return NONE;
    }
    if ("enter" in s || "exit" in s) {
      const want = "enter" in s ? "driving" : "foot";
      if (h.state === want) {
        next();
        return NONE;
      }
      if (!tapped) {
        tapped = true;
        return { buttons: ENTER, x: 0, y: 0 };
      }
      // Slow down before getting out.
      if ("exit" in s && h.car && Math.abs(forwardSpeed(h.car)) > 6) return { buttons: BRAKE, x: 0, y: -1 };
      if (since % 20 === 0) tapped = false;
      return { buttons: 0, x: 0, y: "exit" in s ? -0.3 : 0 };
    }
    if ("job" in s) {
      const job = game.missions.job;
      if (!job) {
        next();
        return NONE;
      }
      const target = job.targets[job.idx];
      if (job.needsCar && h.state === "foot") {
        // Take the nearest car: walk up to it and get in.
        const c = game.nearestCar(60);
        if (!c) return NONE;
        if (Math.hypot(c.x - h.x, c.z - h.z) < 4.2) return since % 10 === 0 ? { buttons: ENTER, x: 0, y: 0 } : NONE;
        const [dx, dz] = [c.x - h.x, c.z - h.z];
        const d = Math.hypot(dx, dz);
        return { buttons: RUN, x: dx / d, y: -dz / d };
      }
      if (h.state === "foot") {
        const [dx, dz] = [target[0] - h.x, target[1] - h.z];
        const d = Math.hypot(dx, dz) || 1;
        return { buttons: RUN, x: dx / d, y: -dz / d };
      }
      const c = h.car;
      if (!c || h.state !== "driving") return NONE;
      const key = job.idx * 1000 + job.started;
      if (pathFor !== key || since % 90 === 0) {
        pathFor = key;
        path = roadRoute(c.x, c.z, target[0], target[1]);
      }
      // Drop waypoints we have reached or left behind.
      while (path.length > 1) {
        const [px, pz] = path[0];
        const ahead = (px - c.x) * Math.sin(c.h) + (pz - c.z) * Math.cos(c.h);
        if (Math.hypot(px - c.x, pz - c.z) < 7 || ahead < -2) path.shift();
        else break;
      }
      const [tx, tz] = path[0];
      let a = Math.atan2(tx - c.x, tz - c.z) - c.h;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      const v = forwardSpeed(c);
      // Wedged on a wall: back out, steering the other way.
      if (backing > 0) {
        backing--;
        return { buttons: 0, x: a > 0 ? 1 : -1, y: -1 };
      }
      stuck = Math.abs(v) < 1.2 ? stuck + 1 : 0;
      if (stuck > 50) {
        stuck = 0;
        backing = 45;
      }
      const dist = Math.hypot(tx - c.x, tz - c.z);
      // Corner speed: slow enough to make the turn before the waypoint.
      const turn = Math.abs(a);
      const want = turn > 0.35 ? 8 + dist * (turn > 1.2 ? 0.15 : 0.45) : (s.speed ?? 30);
      const drift = turn > 0.9 && v > 16;
      const y = v < want ? 1 : v > want + 4 ? -0.7 : 0.1;
      return { buttons: drift ? BRAKE : 0, x: Math.max(-1, Math.min(1, -a * 2.2)), y };
    }
    if ("health" in s) {
      if (h.car) h.car.health = s.health;
      next();
      return NONE;
    }
    if ("heat" in s) {
      game.police.crime(s.heat);
      next();
      return NONE;
    }
    if ("stop" in s) {
      if (since >= s.stop) next();
      return { buttons: BRAKE, x: 0, y: 0 };
    }
    if ("hijack" in s) {
      if (h.state === "driving") {
        next();
        return NONE;
      }
      if (h.state !== "foot") return NONE;
      // Pick a car coming toward us and step into its lane so it brakes.
      let best = null;
      let bd = 45;
      for (const c of game.cars) {
        if (!c.active || c.driver !== "ai") continue;
        const d = Math.hypot(c.x - h.x, c.z - h.z);
        const f = (h.x - c.x) * Math.sin(c.h) + (h.z - c.z) * Math.cos(c.h);
        if (d < 4.3) return { buttons: ENTER, x: 0, y: 0 };
        if (f > 2 && d < bd) {
          bd = d;
          best = c;
        }
      }
      if (!best) return NONE;
      const f = (h.x - best.x) * Math.sin(best.h) + (h.z - best.z) * Math.cos(best.h);
      const stopped = Math.hypot(best.vx, best.vz) < 2;
      const [tx, tz] = stopped ? game.door(best, 1) : [best.x + Math.sin(best.h) * Math.max(3, f), best.z + Math.cos(best.h) * Math.max(3, f)];
      const dx = tx - h.x;
      const dz = tz - h.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) return NONE;
      return { buttons: RUN, x: dx / d, y: -dz / d };
    }
    if ("walk" in s) {
      const [tx, tz] = s.walk;
      const dx = tx - h.x;
      const dz = tz - h.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.6 || since > 600) {
        next();
        return NONE;
      }
      return { buttons: s.run ? RUN : 0, x: dx / d, y: -dz / d };
    }
    // drive
    const c = h.car;
    if (!c) return NONE;
    const [tx, tz] = s.drive[wp];
    const dx = tx - c.x;
    const dz = tz - c.z;
    const d = Math.hypot(dx, dz);
    if (d < (s.reach ?? 6)) {
      wp++;
      if (wp >= s.drive.length) next();
      return { buttons: 0, x: 0, y: 1 };
    }
    let a = Math.atan2(dx, dz) - c.h;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    const v = forwardSpeed(c);
    const steer = Math.max(-1, Math.min(1, -a * 2.2));
    const top = s.speed ?? 30;
    const sharp = Math.abs(a) > 0.6;
    const drift = (s.drift ?? true) && sharp && v > 14;
    const throttle = sharp && v > 18 && !drift ? -0.6 : v < top ? 1 : 0.2;
    return { buttons: drift ? BRAKE : 0, x: steer, y: throttle };
  };
}

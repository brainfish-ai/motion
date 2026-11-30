/**
 * Render a gameplay capture natively: run a scripted route through the
 * simulation (no browser), record every rig transform and the camera as
 * timeline keyframes, and write a Motion SDK scene the CLI exports to MP4.
 *
 *   npm run replay -w @motion-sdk/city-game -- m1 18 out/m1.json
 *   motion-sdk render out/m1.json --export capture -o out/m1.mp4
 *
 * The replay is the same deterministic simulation the browser runs, so the
 * video is exactly what that input produces in the game.
 */
import { writeFileSync } from "node:fs";
import { autopilot } from "../src/autopilot";
import { Game } from "../src/game";
import { DT } from "../src/physics";
import { View, type Sink } from "../src/render";
import { ROUTES } from "../src/routes";
import { buildScene } from "../src/scene";

type V3 = [number, number, number];
interface Key {
  t: number;
  value: V3;
  easing?: string;
}

class Recorder implements Sink {
  t = 0;
  readonly pos = new Map<string, Key[]>();
  readonly rot = new Map<string, Key[]>();
  readonly scale = new Map<string, Key[]>();
  readonly cam: Key[] = [];
  readonly look: Key[] = [];

  private push(map: Map<string, Key[]>, id: string, value: V3, unwrap = false) {
    let keys = map.get(id);
    if (!keys) map.set(id, (keys = []));
    const last = keys[keys.length - 1];
    if (unwrap && last) {
      // Keep Euler angles continuous so interpolation never spins the long way round.
      for (let k = 0; k < 3; k++) {
        while (value[k] - last.value[k] > 180) value[k] -= 360;
        while (value[k] - last.value[k] < -180) value[k] += 360;
      }
    }
    if (last && last.t === this.t) last.value = value;
    else keys.push({ t: +this.t.toFixed(4), value: value.map((v) => +v.toFixed(3)) as V3, easing: "linear" });
  }

  set(id: string, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    this.push(this.pos, id, [px, py, pz]);
    this.push(this.rot, id, [rx, ry, rz], true);
    this.push(this.scale, id, [sx, sy, sz]);
  }
  hide(id: string) {
    this.set(id, 0, -200, 0, 0, 0, 0, 0, 0, 0);
  }
  camera(position: V3, target: V3) {
    this.cam.push({ t: +this.t.toFixed(4), value: position.map((v) => +v.toFixed(3)) as V3, easing: "linear" });
    this.look.push({ t: +this.t.toFixed(4), value: target.map((v) => +v.toFixed(3)) as V3, easing: "linear" });
  }
  flush() {}
}

/** Drop keyframes a linear interpolation of their neighbours already gives. */
function simplify(keys: Key[], eps = 0.004): Key[] {
  if (keys.length < 3) return keys;
  const out = [keys[0]];
  for (let i = 1; i < keys.length - 1; i++) {
    const a = out[out.length - 1];
    const b = keys[i];
    const c = keys[i + 1];
    const k = (b.t - a.t) / (c.t - a.t);
    const off = b.value.some((v, j) => Math.abs(a.value[j] + (c.value[j] - a.value[j]) * k - v) > eps * Math.max(1, Math.abs(v) * 0.01));
    if (off) out.push(b);
  }
  out.push(keys[keys.length - 1]);
  return out;
}

const [route = "m1", seconds = "18", out = `${route}.json`, fpsArg = "30"] = process.argv.slice(2);
const fps = Number(fpsArg);
const game = new Game(2026);
const script = autopilot(game, ROUTES[route]);
const rec = new Recorder();
const view = new View(rec, game);
const total = Math.round(Number(seconds) * 60);
const every = Math.round(60 / fps);
for (let tick = 0; tick <= total; tick++) {
  if (tick % every === 0) {
    rec.t = tick * DT;
    view.draw();
  }
  game.step(script(game.tick));
}

const scene = buildScene(game.city) as Record<string, unknown>;
const tracks: Record<string, unknown> = {};
let n = 0;
for (const [prop, map] of [
  ["position", rec.pos],
  ["rotation", rec.rot],
  ["scale", rec.scale],
] as const)
  for (const [id, keys] of map) {
    const k = simplify(keys);
    if (k.length === 1 && prop !== "position") {
      const v = k[0].value;
      if (prop === "scale" && v.every((x) => x === 1)) continue;
      if (prop === "rotation" && v.every((x) => x === 0)) continue;
    }
    tracks[`${prop[0]}${n++}`] = { target: id, property: prop, keyframes: k };
  }
tracks.cam = { target: "$camera", property: "position", keyframes: simplify(rec.cam) };
tracks.look = { target: "$camera", property: "look_at", keyframes: simplify(rec.look) };
const duration = Number(seconds);
scene.timeline = { duration, tracks };
scene.exports = { capture: { preset: "x_16x9", fps, duration, seamless_loop: false } };
writeFileSync(out, JSON.stringify(scene));
console.log(`${out}: ${Object.keys(tracks).length} tracks, ${duration}s at ${fps} fps`);

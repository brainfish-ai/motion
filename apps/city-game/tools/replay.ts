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

/** The HUD as ASS subtitles, burned in with ffmpeg after the native render. */
class HudTrack {
  private lines: string[] = [];
  private last = new Map<string, { text: string; from: number }>();
  /** Show `text` in `style` from now until it changes. */
  hold(style: string, text: string, t: number) {
    const cur = this.last.get(style);
    if (cur && cur.text === text) return;
    if (cur && cur.text) this.lines.push(this.line(style, cur.from, t, cur.text));
    this.last.set(style, { text, from: t });
  }
  flash(style: string, text: string, from: number, seconds: number) {
    this.lines.push(this.line(style, from, from + seconds, text));
  }
  private line(style: string, a: number, b: number, text: string) {
    const ts = (x: number) => {
      const h = Math.floor(x / 3600);
      const m = Math.floor((x % 3600) / 60);
      const s = (x % 60).toFixed(2).padStart(5, "0");
      return `${h}:${String(m).padStart(2, "0")}:${s}`;
    };
    return `Dialogue: 0,${ts(a)},${ts(b)},${style},,0,0,0,,${text}`;
  }
  write(end: number): string {
    for (const [style, cur] of this.last) if (cur.text) this.lines.push(this.line(style, cur.from, end, cur.text));
    const fmt = "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";
    const st = (name: string, size: number, color: string, align: number, mv: number, extra = "1,3,2") =>
      `Style: ${name},Inter,${size},${color},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,1,0,${extra},${align},28,28,${mv},1`;
    return [
      "[Script Info]",
      "ScriptType: v4.00+",
      "PlayResX: 1280",
      "PlayResY: 720",
      "",
      "[V4+ Styles]",
      fmt,
      st("Cash", 40, "&H004AFF7D", 9, 18),
      st("Stars", 34, "&H001FD2FF", 9, 66),
      st("Speed", 46, "&H00FFFFFF", 3, 22),
      st("Toast", 84, "&H001FD2FF", 5, 0, "1,5,3"),
      st("Busted", 84, "&H00FFA34A", 5, 0, "1,5,3"),
      st("Wasted", 84, "&H005533FF", 5, 0, "1,5,3"),
      st("Radio", 34, "&H00FFFFFF", 8, 150, "3,6,0").replace("&H80000000,-1", "&H40D62BFF,-1"),
      st("Mission", 24, "&H001FD2FF", 7, 18),
      st("Brand", 18, "&H80FFFFFF", 1, 18),
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      ...this.lines,
      "",
    ].join("\n");
  }
}

const [route = "m1", seconds = "18", out = `${route}.json`, fpsArg = "30"] = process.argv.slice(2);
const fps = Number(fpsArg);
const game = new Game(2026);
const script = autopilot(game, ROUTES[route]);
const rec = new Recorder();
const view = new View(rec, game);
const hud = new HudTrack();
const total = Math.round(Number(seconds) * 60);
const every = Math.round(60 / fps);
for (let tick = 0; tick <= total; tick++) {
  const t = tick * DT;
  if (tick % every === 0) {
    rec.t = t;
    view.draw();
    const h = game.hero;
    hud.hold("Cash", `$${game.cash.toLocaleString("en-US")}`, t);
    const stars = game.police.stars;
    hud.hold("Stars", stars ? "★".repeat(stars) + "{\\c&H40FFFFFF&}" + "★".repeat(5 - stars) : "", t);
    hud.hold("Speed", h.state === "driving" && !game.down ? `${Math.round(Math.hypot(h.vx, h.vz) * 3.6)}{\\fs16} KM/H` : "", t);
    const m = game.missions.text().split("\n");
    hud.hold("Mission", m[0] ? `{\\c&H8BFF3D&}${m[0]}{\\r}\\N${m[1]}  {\\c&H1FD2FF&}${m[2]}` : "", t);
    hud.hold("Brand", "MOTION CITY · rendered with Motion SDK", t);
  }
  game.step(script(game.tick));
  for (const e of game.events.splice(0)) {
    if (e.type === "radio" && e.text) {
      const [freq, name] = e.text.split(" · ");
      hud.flash("Radio", `{\\fs40}${freq}\\N{\\fs20}${(name ?? "").toUpperCase()}`, t, 3);
    }
    if (e.type === "busted") hud.flash("Busted", "BUSTED", t, 2.5);
    if (e.type === "wasted") hud.flash("Wasted", "WASTED", t, 2.5);
    if (e.type === "mission" && e.text) hud.flash("Toast", e.text, t, 2.2);
    if (e.type === "toast" && e.text) hud.flash("Toast", e.text, t, 2.5);
  }
}
writeFileSync(out.replace(/\.json$/, "") + ".ass", hud.write(Number(seconds)));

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

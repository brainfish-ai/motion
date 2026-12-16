/**
 * @motion-sdk/scene/film: long-form films as one typed project.
 *
 * A film is written the way a screenplay is broken down: sequences hold
 * scenes, scenes hold shots, and shots hold beats, all on one master
 * timeline. Sets, characters and props are defined once and reused by every
 * shot they appear in. An edit decision list (`edit`) orders the shots and
 * picks their transitions, and `clips` name ranges of the master that export
 * as short videos (vertical framings included).
 *
 * ```ts
 * import { film, set, character, act } from "@motion-sdk/scene/film";
 *
 * const meadow = set("meadow", { ground: { mesh: mesh({ plane: { size: [40, 40] } }) } });
 * const hero = character("hero", (take: { mood: "calm" | "happy" }) => ({ body: { mesh: ... } }));
 *
 * const short = film({
 *   title: "Hello",
 *   canvas: { width: 1920, height: 1080, fps: 30 },
 *   sequences: [{ name: "intro", scenes: [{ name: "meadow", set: meadow, shots: [
 *     { name: "wide", duration: 4, camera: { position: [0, 2, 10], target: [0, 1, 0] }, cast: [act(hero, { mood: "calm" })],
 *       beats: [{ name: "smile", at: 2, caption: "Hi!" }] },
 *   ] }] }],
 *   clips: { smile: { from: "meadow/wide#smile", before: 1, after: 2, formats: { vertical: { preset: "x_9x16", framing: "cover" } } } },
 * });
 * export default short.scene; // plain scene JSON, ready for createPlayer or the CLI
 * ```
 *
 * `film()` compiles to the ordinary scene document: the edit becomes
 * `shots`, each set and each take becomes a node group that is only visible
 * (scale 1) during its shots, beats and shot-local tracks become timeline
 * keyframes, and clips become `exports` entries with `start` and `duration`.
 * `short.timeline` is the film's structure in master time (sequence, scene,
 * shot, beat and clip ranges) for editors and timeline UIs.
 *
 * Films that dissolve between shots, remap a shot's time or map more
 * textures than one frame holds compile in owned mode instead: each shot
 * lists the set and take roots it shows (`shots[].nodes`), and only those
 * are drawn and kept loaded while it plays. A sequence's `post` and a
 * shot's `post` grade them. These render with the native tools (CLI,
 * export), not the browser player.
 */
import type {
  AudioClip,
  Caption,
  Color,
  Easing,
  ExportTarget,
  Node,
  PostOverride,
  RemapKey,
  Scene,
  Sequence,
  Shot,
  ShotTransition,
  TimeRemap,
  Timeline,
  Track,
  Vec3,
} from "./generated.ts";

/** A place: nodes shared by every shot that uses the set. Defined once. */
export interface FilmSet {
  readonly kind: "set";
  readonly id: string;
  readonly nodes: Record<string, Node>;
}

/**
 * A character or prop: a function from a take (what it does in one shot: a
 * clip, an expression, a pose) to the nodes that draw it. Ids are local to
 * the take; `film()` prefixes them per shot and rewires `parent`, `model.bones` and
 * constraint targets that point at other local nodes.
 */
export interface FilmActor<T> {
  readonly kind: "character" | "prop";
  readonly id: string;
  readonly build: (take: T, shot: TakeContext) => Record<string, Node>;
}

/** What a take knows about the shot it plays in. */
export interface TakeContext {
  /** The shot's start on the master timeline, in seconds. */
  start: number;
  /** The shot's length in seconds. */
  duration: number;
  /** `scene/shot`. */
  shot: string;
}

/** Where an actor stands in a shot, and how it moves (times relative to the shot). */
export interface Staging {
  /** Position of the take's root. */
  at?: Vec3;
  /** Turn about y, in degrees. */
  turn?: number;
  /** Uniform or per-axis scale. */
  scale?: number | Vec3;
  /** Blocking: keys for the root's position and turn, `t` in shot seconds. */
  moves?: { t: number; at?: Vec3; turn?: number; easing?: Easing }[];
}

/** One actor in one shot: built by {@link act}. */
export interface Performance {
  readonly actor: FilmActor<never>;
  readonly take: unknown;
  readonly staging: Staging;
}

/** A named moment inside a shot: addressable as `scene/shot#beat`. */
export interface FilmBeat {
  name: string;
  /** Seconds into the shot. */
  at: number;
  /** Burned into clip exports that cover this beat, until the next captioned beat or the shot's end. */
  caption?: string;
  /** For people: what happens here. */
  note?: string;
}

/** One shot: a camera, a set, the cast and its beats. */
export interface FilmShot extends Omit<Shot, "name" | "duration" | "nodes" | "sequence"> {
  name: string;
  /** Seconds. `duration * fps` must be whole, so cuts land on frames. */
  duration: number;
  /** Defaults to the scene's set. */
  set?: FilmSet;
  /** Defaults to the scene's cast. */
  cast?: Performance[];
  beats?: FilmBeat[];
  /**
   * Shot-local keyframes, `t` in shot seconds. A target that names an actor
   * in this shot's cast (`"hero"`) means its take root; `"hero/arm"` means a
   * node inside the take. Any other target is a scene node.
   */
  tracks?: Record<string, Track>;
  /** For people: framing, intent. */
  note?: string;
}

export interface FilmScene {
  name: string;
  set?: FilmSet;
  cast?: Performance[];
  shots: FilmShot[];
}

export interface FilmSequence {
  name: string;
  /** Act number in a three-act structure, for people and timeline UIs. */
  act?: number;
  /** Post for every shot in the sequence (exposure, grade, bloom, depth of field, vignette, grain); a shot's own `post` wins. */
  post?: PostOverride;
  scenes: FilmScene[];
}

/** An entry of the edit decision list: a shot, and optionally the transition into it. */
export type EditEntry = string | { shot: string; transition?: ShotTransition | null };

/** A sound placed by reference: `at` is a time or a ref (its start), plus `delay` seconds. */
export interface FilmSound extends Omit<AudioClip, "start" | "in_beats"> {
  at: string | number;
  delay?: number;
}

/** A short clip: a range of the master, exported in one or more framings. */
export interface FilmClip {
  /** Where it starts: a sequence, scene, `scene/shot` or `scene/shot#beat`. */
  from: string;
  /** Where it ends (the end of that ref). Defaults to `from`. */
  to?: string;
  /** Seconds before `from`. */
  before?: number;
  /** Seconds after the end. */
  after?: number;
  title?: string;
  /**
   * One export per entry (`<clip>_<format>`, or `<clip>` for a single
   * entry). Defaults to `{ master: {} }`, the canvas framing.
   */
  formats?: Record<string, Omit<ExportTarget, "start" | "duration">>;
  /** Burn the covered beats' captions in (default true). */
  captions?: boolean;
}

export interface FilmInput extends Omit<Scene, "shots" | "timeline" | "nodes" | "audio" | "meta" | "clips" | "sequences"> {
  title: string;
  /** One sentence: who wants what, and what stands in the way. */
  logline?: string;
  sequences: FilmSequence[];
  /** Nodes in every shot (sky, distant hills, a sun). */
  nodes?: Record<string, Node>;
  /** Extra master-timeline settings and tracks (`duration` comes from the edit; `loop` defaults to `once`). */
  timeline?: Omit<Timeline, "duration">;
  /** The edit decision list. Defaults to every shot in story order. */
  edit?: EditEntry[];
  audio?: FilmSound[];
  clips?: Record<string, FilmClip>;
  /** The scene's reusable timeline clips (`Scene.clips`), passed through. */
  timeline_clips?: Scene["clips"];
  /**
   * Compile with shot-owned nodes (`shots[].nodes`) instead of visibility
   * keyframes. Defaults to on when the edit dissolves, a shot remaps time,
   * or the materials map more than 64 textures.
   */
  owned?: boolean;
}

/** A range of the master timeline, in seconds. */
export interface Span {
  start: number;
  end: number;
}

/** The film's structure in master time: for editors and timeline UIs. */
export interface FilmTimeline {
  title: string;
  logline?: string;
  fps: number;
  duration: number;
  sequences: (Span & { name: string; act?: number })[];
  scenes: (Span & { name: string; sequence: string })[];
  shots: (Span & { id: string; name: string; scene: string; sequence: string; note?: string })[];
  beats: { id: string; name: string; shot: string; t: number; caption?: string; note?: string }[];
  clips: (Span & { name: string; title?: string; exports: string[] })[];
}

export interface Film {
  /** The plain scene document. */
  scene: Scene;
  timeline: FilmTimeline;
}

/** A set: nodes shared by every shot that uses it. */
export function set(id: string, nodes: Record<string, Node>): FilmSet {
  return { kind: "set", id, nodes };
}

/** A character: `build` turns a take into nodes (see {@link FilmActor}). */
export function character<T = void>(id: string, build: (take: T, shot: TakeContext) => Record<string, Node>): FilmActor<T> {
  return { kind: "character", id, build };
}

/** A prop: like a character, usually with simpler takes. */
export function prop<T = void>(id: string, build: (take: T, shot: TakeContext) => Record<string, Node>): FilmActor<T> {
  return { kind: "prop", id, build };
}

/** Cross-dissolve into a shot: both shots render and blend over `duration` seconds, centred on the cut. */
export function dissolve(duration = 0.5): ShotTransition {
  return { dissolve: { duration } };
}

/** Dip through a colour: the outgoing shot fades to `color`, holds for `hold` seconds, then the next fades up. */
export function dip(color: Color = "#000000", duration = 1, hold = 0): ShotTransition {
  return { dip: { color, duration, hold } };
}

/** A shot's time played at a constant `speed` (0.25 is quarter-speed slow motion). */
export function speed(rate: number): TimeRemap {
  return { speed: rate };
}

/** A speed ramp: `[shot time, action time]` pairs, eased between (linear by default). */
export function ramp(keys: [number, number, Easing?][]): TimeRemap {
  return { keys: keys.map(([t, source, easing]): RemapKey => ({ t, source, ...(easing ? { easing } : {}) })) };
}

/** Hold the picture from `at` shot seconds on (optionally after a remap). */
export function freeze(at: number, remap: TimeRemap = {}): TimeRemap {
  return { ...remap, freeze: at };
}

/** Play a shot backwards (optionally after a remap). */
export function reverse(remap: TimeRemap = {}): TimeRemap {
  return { ...remap, reverse: true };
}

/** Put an actor in a shot with a take and staging. */
export function act<T>(actor: FilmActor<T>, take: T, staging: Staging = {}): Performance {
  return { actor: actor as unknown as FilmActor<never>, take, staging };
}

const ID = /^[A-Za-z0-9_-]+$/;
const EPS = 1e-6;

function fail(message: string): never {
  throw new Error(`film: ${message}`);
}

function checkName(kind: string, name: string) {
  if (!ID.test(name)) fail(`${kind} name "${name}" may only use letters, digits, "_" and "-"`);
}

function frames(seconds: number, fps: number, what: string) {
  const f = seconds * fps;
  if (Math.abs(f - Math.round(f)) > 1e-6) {
    const near = Math.round(f) / fps;
    fail(`${what} is ${seconds} s, which is ${f.toFixed(3)} frames at ${fps} fps; use ${+near.toFixed(6)} s so the cut lands on a frame`);
  }
  return Math.round(f);
}

const round = (t: number, fps: number) => Math.round(t * fps) / fps;

/** `"a-b c"` -> `"a_b_c"` for node ids. */
const slug = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");

interface Placed {
  sequence: FilmSequence;
  scene: FilmScene;
  shot: FilmShot;
  id: string;
  start: number;
  end: number;
  transition?: ShotTransition | null;
}

/** Visible (scale `on`) only inside `windows`, hidden (scale 0) elsewhere. */
function visibility(target: string, windows: Span[], on: Vec3, duration: number): Track | null {
  const merged: Span[] = [];
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end + EPS) last.end = Math.max(last.end, w.end);
    else merged.push({ ...w });
  }
  if (merged.length === 1 && merged[0].start <= EPS && merged[0].end >= duration - EPS) return null;
  const off: Vec3 = [0, 0, 0];
  const hold: Easing = { steps: 1 };
  const keys: Track["keyframes"] = [];
  const at = (t: number, value: Vec3) => {
    const prev = keys[keys.length - 1];
    if (prev && Math.abs(prev.t - t) < EPS) prev.value = value;
    else keys.push({ t, value, easing: hold });
  };
  at(0, merged[0].start <= EPS ? on : off);
  for (const w of merged) {
    if (w.start > EPS) at(w.start, on);
    if (w.end < duration - EPS) at(w.end, off);
  }
  return { target, property: "scale", keyframes: keys };
}

function rewire(node: Node, local: Set<string>, prefix: string): Node {
  const p = (id: string) => (local.has(id) ? `${prefix}${id}` : id);
  const out: Node = { ...node };
  if (node.constrain) {
    out.constrain = node.constrain.map((c) => {
      const [kind, body] = Object.entries(c)[0] as [string, Record<string, unknown>];
      const b = { ...body };
      for (const key of ["to", "at"]) if (typeof b[key] === "string") b[key] = p(b[key] as string);
      return { [kind]: b } as unknown as typeof c;
    });
  }
  if (node.ik) out.ik = { ...node.ik, target: p(node.ik.target), ...(node.ik.pole ? { pole: p(node.ik.pole) } : {}) };
  // A rigged model's joints driven by take nodes (`model.bones`) follow the rename too.
  const model = node.mesh?.geometry && "model" in node.mesh.geometry ? node.mesh.geometry.model : undefined;
  if (model?.bones && Object.keys(model.bones).length) {
    const bones = Object.fromEntries(Object.entries(model.bones).map(([joint, id]) => [joint, p(id)]));
    out.mesh = { ...node.mesh!, geometry: { model: { ...model, bones } } };
  }
  return out;
}

/** Compile a film to a scene document and its timeline. Throws on a broken reference or an off-frame cut. */
export function film(input: FilmInput): Film {
  const { title, logline, sequences, nodes: worldNodes, timeline: tl, edit, audio, clips, exports, timeline_clips, owned: ownedIn, ...rest } = input;
  const fps = input.canvas?.fps ?? 30;

  // Story order, with unique names.
  const story: Omit<Placed, "start" | "end">[] = [];
  const seqNames = new Set<string>();
  const sceneNames = new Set<string>();
  for (const sequence of sequences) {
    checkName("sequence", sequence.name);
    if (seqNames.has(sequence.name)) fail(`two sequences are named "${sequence.name}"`);
    seqNames.add(sequence.name);
    for (const scene of sequence.scenes) {
      checkName("scene", scene.name);
      if (sceneNames.has(scene.name) || seqNames.has(scene.name)) fail(`"${scene.name}" names two sequences or scenes; scene names must be unique across the film`);
      sceneNames.add(scene.name);
      const shotNames = new Set<string>();
      for (const shot of scene.shots) {
        checkName("shot", shot.name);
        if (shotNames.has(shot.name)) fail(`scene "${scene.name}" has two shots named "${shot.name}"`);
        shotNames.add(shot.name);
        story.push({ sequence, scene, shot, id: `${scene.name}/${shot.name}` });
      }
    }
  }
  if (!story.length) fail("a film needs at least one shot");
  const byId = new Map(story.map((s) => [s.id, s]));

  // The edit decision list decides order and transitions.
  const order = (edit ?? story.map((s) => s.id)).map((e) => {
    const ref = typeof e === "string" ? e : e.shot;
    const found = byId.get(ref);
    if (!found) fail(`the edit names "${ref}", which is not a shot; shots are ${[...byId.keys()].join(", ")}`);
    return { ...found, transition: typeof e === "string" ? found.shot.transition : e.transition };
  });
  const placed: Placed[] = [];
  let clock = 0;
  for (const s of order) {
    const n = frames(s.shot.duration, fps, `shot "${s.id}"`);
    if (n <= 0) fail(`shot "${s.id}" needs a positive duration`);
    const start = clock;
    clock = round(clock + s.shot.duration, fps);
    placed.push({ ...s, start, end: clock });
  }
  const duration = clock;
  const mapped = Object.values(rest.materials ?? {}).reduce(
    (n, m) => n + [m.map, m.emissive_map, m.occlusion_map, m.alpha_map, m.normal_map, m.metallic_roughness_map].filter((x) => x && rest.textures?.[x.texture]).length,
    0,
  );
  const owned = ownedIn ?? (placed.some((p, i) => (i > 0 && !!p.transition && "dissolve" in p.transition) || !!p.shot.remap) || mapped > 64);
  const ownedBy = placed.map((): string[] => []);
  const keyOf = (p: Placed, i: number) => `${slug(p.scene.name)}_${slug(p.shot.name)}${placed.filter((q) => q.id === p.id).length > 1 ? `_${i}` : ""}`;

  const nodes: Record<string, Node> = {};
  const tracks: Record<string, Track> = { ...(tl?.tracks ?? {}) };
  const add = (id: string, node: Node, owner: string) => {
    if (nodes[id]) fail(`node id "${id}" (from ${owner}) is already used; rename one of them`);
    nodes[id] = node;
  };
  for (const [id, n] of Object.entries(worldNodes ?? {})) add(id, n, "the film's nodes");

  // Sets: one group each, visible during the shots that use it.
  const setWindows = new Map<FilmSet, Span[]>();
  for (const p of placed) {
    const s = p.shot.set ?? p.scene.set;
    if (!s) continue;
    setWindows.set(s, [...(setWindows.get(s) ?? []), { start: p.start, end: p.end }]);
  }
  for (const [s, windows] of setWindows) {
    checkName("set", s.id);
    const root = `set_${s.id}`;
    add(root, {}, `set "${s.id}"`);
    for (const [id, n] of Object.entries(s.nodes)) add(id, n.parent ? n : { ...n, parent: root }, `set "${s.id}"`);
    if (owned) {
      placed.forEach((p, i) => (p.shot.set ?? p.scene.set) === s && ownedBy[i].push(root));
      continue;
    }
    const v = visibility(root, windows, [1, 1, 1], duration);
    if (v) tracks[`vis_${root}`] = v;
  }

  // Takes: each actor in each shot is its own node group.
  placed.forEach((p, i) => {
    const key = keyOf(p, i);
    const cast = p.shot.cast ?? p.scene.cast ?? [];
    const roots = new Map<string, { root: string; prefix: string; local: Set<string> }>();
    for (const perf of cast) {
      const a = perf.actor;
      checkName(a.kind, a.id);
      if (roots.has(a.id)) fail(`shot "${p.id}" casts "${a.id}" twice`);
      const root = `${a.id}__${key}`;
      const prefix = `${root}__`;
      const built = a.build(perf.take as never, { start: p.start, duration: p.end - p.start, shot: p.id });
      const local = new Set(Object.keys(built));
      roots.set(a.id, { root, prefix, local });
      const st = perf.staging;
      const sc: Vec3 = typeof st.scale === "number" ? [st.scale, st.scale, st.scale] : st.scale ?? [1, 1, 1];
      add(root, { transform: { position: st.at ?? [0, 0, 0], rotation: [0, st.turn ?? 0, 0], scale: sc } }, `${a.kind} "${a.id}" in ${p.id}`);
      for (const [id, n] of Object.entries(built)) {
        const node = rewire(n, local, prefix);
        node.parent = n.parent ? (local.has(n.parent) ? `${prefix}${n.parent}` : n.parent) : root;
        add(`${prefix}${id}`, node, `${a.kind} "${a.id}" in ${p.id}`);
      }
      if (owned) ownedBy[i].push(root);
      else {
        const v = visibility(root, [{ start: p.start, end: p.end }], sc, duration);
        if (v) tracks[`vis_${root}`] = v;
      }
      if (st.moves?.length) {
        const ks = [...st.moves].sort((x, y) => x.t - y.t);
        const pos = ks.filter((k) => k.at);
        const rot = ks.filter((k) => k.turn !== undefined);
        if (pos.length)
          tracks[`move_${root}`] = { target: root, property: "position", keyframes: pos.map((k) => ({ t: round(p.start + k.t, fps * 4), value: k.at as Vec3, ...(k.easing ? { easing: k.easing } : {}) })) };
        if (rot.length)
          tracks[`turn_${root}`] = { target: root, property: "rotation", keyframes: rot.map((k) => ({ t: round(p.start + k.t, fps * 4), value: [0, k.turn as number, 0] as Vec3, ...(k.easing ? { easing: k.easing } : {}) })) };
      }
    }
    // Shot-local tracks move into master time.
    for (const [id, t] of Object.entries(p.shot.tracks ?? {})) {
      const [actor, inner] = t.target.split("/", 2);
      const r = roots.get(actor);
      const target = r ? (inner ? `${r.prefix}${inner}` : r.root) : t.target;
      if (r && inner && !r.local.has(inner)) fail(`shot "${p.id}" track "${id}" targets "${t.target}", but "${actor}" has no node "${inner}" in this take`);
      tracks[`${key}__${id}`] = { ...t, target, keyframes: (t.keyframes ?? []).map((k) => ({ ...k, t: p.start + k.t })) };
    }
  });

  // References: sequence, scene, scene/shot, scene/shot#beat.
  const spans = new Map<string, Span>();
  const widen = (k: string, s: Span) => {
    const cur = spans.get(k);
    spans.set(k, cur ? { start: Math.min(cur.start, s.start), end: Math.max(cur.end, s.end) } : { ...s });
  };
  const beats: FilmTimeline["beats"] = [];
  for (const p of placed) {
    widen(p.sequence.name, p);
    widen(p.scene.name, p);
    widen(p.id, p);
    const names = new Set<string>();
    for (const b of p.shot.beats ?? []) {
      checkName("beat", b.name);
      if (names.has(b.name)) fail(`shot "${p.id}" has two beats named "${b.name}"`);
      names.add(b.name);
      if (b.at < 0 || b.at > p.end - p.start + EPS) fail(`beat "${p.id}#${b.name}" is at ${b.at} s, outside its ${p.end - p.start} s shot`);
      const t = round(p.start + b.at, fps);
      spans.set(`${p.id}#${b.name}`, { start: t, end: t });
      beats.push({ id: `${p.id}#${b.name}`, name: b.name, shot: p.id, t, ...(b.caption ? { caption: b.caption } : {}), ...(b.note ? { note: b.note } : {}) });
    }
  }
  const resolve = (ref: string, what: string): Span => {
    const s = spans.get(ref);
    if (!s) fail(`${what} refers to "${ref}", which is not a sequence, scene, shot or beat in the edit`);
    return s;
  };

  // Captions: a captioned beat shows until the next captioned beat or its shot's end.
  const captions: Caption[] = [];
  const captioned = beats.filter((b) => b.caption).sort((a, b) => a.t - b.t);
  captioned.forEach((b, i) => {
    const shotEnd = spans.get(b.shot)!.end;
    const next = captioned[i + 1]?.t ?? Infinity;
    captions.push({ start: b.t, end: Math.min(shotEnd, next), text: b.caption as string });
  });

  // Clips become exports.
  const outExports: Record<string, ExportTarget> = { ...(exports ?? {}) };
  const clipList: FilmTimeline["clips"] = [];
  for (const [name, c] of Object.entries(clips ?? {})) {
    checkName("clip", name);
    const a = resolve(c.from, `clip "${name}"`);
    const b = c.to ? resolve(c.to, `clip "${name}"`) : a;
    const start = Math.max(0, round(a.start - (c.before ?? 0), fps));
    const end = Math.min(duration, round(b.end + (c.after ?? 0), fps));
    if (end - start < 1 / fps - EPS) fail(`clip "${name}" is empty; give a beat clip \`after\` (or \`before\`) seconds`);
    const formats = c.formats ?? { master: {} };
    const ids: string[] = [];
    const entries = Object.entries(formats);
    for (const [fmt, target] of entries) {
      const id = entries.length === 1 ? name : `${name}_${fmt}`;
      if (outExports[id]) fail(`export "${id}" (clip "${name}") is already defined`);
      const caps = c.captions === false ? [] : captions.filter((k) => k.end > start + EPS && k.start < end - EPS).map((k) => ({ ...k, start: Math.max(k.start, start), end: Math.min(k.end, end) }));
      outExports[id] = { seamless_loop: false, ...target, start, duration: round(end - start, fps), ...(caps.length || target.captions ? { captions: [...(target.captions ?? []), ...caps] } : {}) };
      ids.push(id);
    }
    clipList.push({ name, start, end, exports: ids, ...(c.title ? { title: c.title } : {}) });
  }

  const sound: AudioClip[] = (audio ?? []).map(({ at, delay, ...s }, i) => {
    const t = typeof at === "number" ? at : resolve(at, `sound ${i} (${s.src})`).start;
    return { ...s, start: Math.max(0, t + (delay ?? 0)) };
  });

  const looks: Record<string, Sequence> = {};
  for (const q of sequences) if (q.post) looks[q.name] = { post: q.post };
  const shots: Shot[] = placed.map((p, i) => {
    const { name, set: _set, cast: _cast, beats: _beats, tracks: _tracks, note: _note, transition: _t, ...shot } = p.shot;
    return {
      ...shot,
      name: p.id,
      duration: p.end - p.start,
      ...(p.transition ? { transition: p.transition } : {}),
      ...(looks[p.sequence.name] ? { sequence: p.sequence.name } : {}),
      ...(owned && ownedBy[i].length ? { nodes: ownedBy[i] } : {}),
    };
  });

  const scene: Scene = {
    ...rest,
    meta: { title, description: logline ?? "" },
    shots,
    nodes,
    timeline: { loop: "once", ...tl, duration, tracks },
    ...(Object.keys(looks).length ? { sequences: looks } : {}),
    ...(Object.keys(outExports).length ? { exports: outExports } : {}),
    ...(sound.length ? { audio: sound } : {}),
    ...(timeline_clips ? { clips: timeline_clips } : {}),
  };

  // Contiguous runs, for timeline UIs.
  const runs = <K extends string>(key: (p: Placed) => K) => {
    const out: (Span & { k: K; p: Placed })[] = [];
    for (const p of placed) {
      const last = out[out.length - 1];
      if (last && last.k === key(p)) last.end = p.end;
      else out.push({ k: key(p), p, start: p.start, end: p.end });
    }
    return out;
  };
  const timeline: FilmTimeline = {
    title,
    ...(logline ? { logline } : {}),
    fps,
    duration,
    sequences: runs((p) => p.sequence.name).map((r) => ({ name: r.k, start: r.start, end: r.end, ...(r.p.sequence.act ? { act: r.p.sequence.act } : {}) })),
    scenes: runs((p) => p.scene.name).map((r) => ({ name: r.k, sequence: r.p.sequence.name, start: r.start, end: r.end })),
    shots: placed.map((p) => ({ id: p.id, name: p.shot.name, scene: p.scene.name, sequence: p.sequence.name, start: p.start, end: p.end, ...(p.shot.note ? { note: p.shot.note } : {}) })),
    beats,
    clips: clipList,
  };
  return { scene, timeline };
}

/** Which shot of a film timeline is on screen at master time `t`. */
export function shotAt(timeline: FilmTimeline, t: number): FilmTimeline["shots"][number] | undefined {
  return timeline.shots.find((s) => t >= s.start - EPS && t < s.end - EPS) ?? timeline.shots[timeline.shots.length - 1];
}

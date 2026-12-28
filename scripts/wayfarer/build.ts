// Builds the `wayfarer-evolution` seed. The palette script is the source of truth for every
// bound finish, so the scene and the code users edit can't drift apart.
//
//   node scripts/wayfarer/generate.mjs

import { lineCount, read } from "../../src/engine/script.ts";
import type { BindingTarget, Graph, SceneDocument, ScriptBinding, Vec3 } from "../../src/engine/types.ts";
import { triangles } from "../../src/viewport3d/geometry.ts";
import { key, type Kit, kit, object, track } from "../storybook/kit.ts";
import { type Act, ACT_FRAMES, FPS, FRAMES } from "./acts/act.ts";
import { canyon } from "./acts/canyon.ts";
import { coast } from "./acts/coast.ts";
import { dunes } from "./acts/dunes.ts";
import { reef } from "./acts/reef.ts";
import { addCamera, CAMERA } from "./camera.ts";
import { environment } from "./environment.ts";
import { addLights } from "./lighting.ts";
import { addMaterials, M, PALETTE } from "./materials.ts";
import { buildCore } from "./parts/core.ts";

export const SEED_ID = "wayfarer-evolution";
export const SCRIPT_FILES = ["wayfarer.scene.ts", PALETTE] as const;
export type Scripts = Record<(typeof SCRIPT_FILES)[number], string>;

const MAIN = SCRIPT_FILES[0];
/** How far below the stage an act waits for its turn. */
const OFFSTAGE = -60;

/** Each act's set stands on stage only for its own six seconds. */
function stage(k: Kit, id: string, act: number, acts: number) {
  const on = (value: number, off: number) => Array.from({ length: acts }, (_, i) => key(i * ACT_FRAMES, i === act ? value : off, "hold"));
  const set = k.objects.find((o) => o.id === id)!;
  set.transform.position = [0, act === 0 ? 0 : OFFSTAGE, 0];
  if (act !== 0) set.opacity = 0;
  track(k, id, "pos.y", on(0, OFFSTAGE));
  track(k, id, "opacity", on(1, 0));
}

/** Carries the shared core through the acts that show it. */
function carryCore(k: Kit, acts: Act[]) {
  const first = acts[0].core!;
  const root = buildCore(k, "automaton", { at: first.from, turn: first.turn, parent: "scene_root", detail: true });
  const span = (from: number, to: number, i: number) => [key(i * ACT_FRAMES, from, "linear"), key((i + 1) * ACT_FRAMES - 1, to, "hold")];
  const sweep = (values: (core: NonNullable<Act["core"]>) => [number, number], absent: number) =>
    acts.flatMap((act, i) => {
      const [from, to] = act.core ? values(act.core) : [absent, absent];
      return span(from, to, i);
    });
  (["x", "y", "z"] as const).forEach((axis, i) => {
    const away = i === 1 ? OFFSTAGE : 0;
    track(k, root, `pos.${axis}`, sweep((core) => [core.from[i], core.to[i]], away));
    track(k, root, `rot.${axis}`, sweep((core) => [core.turn[i], (core.turnTo ?? core.turn)[i]], 0));
  });
  track(k, root, "scale", sweep((core) => [core.size ?? 1, core.size ?? 1], 1));
  track(k, root, "opacity", sweep(() => [1, 1], 0));
}

function bound(scripts: Scripts, block: string, name: string, target: BindingTarget) {
  const binding: ScriptBinding = { script: MAIN, block, key: name, min_decimals: 0, target };
  const value = read(scripts[MAIN], binding);
  if (value === null) throw new Error(`${MAIN}: no \`${name}\` in \`${block}\``);
  return { binding, value };
}

const GRAPH: Graph = {
  nodes: [
    { id: "core", title: "AutomatonCore", tag: "geo", kind: "geo", x: 24, y: 40, w: 168, block: "export default studioScene", rows: [{ k: "forms", v: "4" }, { k: "seconds", v: "24" }], outputs: [{ id: "out", at: 0.5 }] },
    {
      id: "metals",
      title: "BrassAndCeramic",
      tag: "mat",
      kind: "mat",
      x: 24,
      y: 170,
      w: 168,
      block: "export default studioScene",
      rows: [
        { k: "brass", fmt: "color", target: { kind: "material", material: M.brass, param: "base_color" } },
        { k: "ceramic", fmt: "color", target: { kind: "material", material: M.ceramic, param: "base_color" } },
      ],
      outputs: [{ id: "out", at: 0.5, kind: "mat" }],
    },
    {
      id: "scene",
      title: "Wayfarer",
      tag: "rig",
      kind: "scene",
      x: 232,
      y: 100,
      w: 170,
      block: "export default studioScene",
      rows: [{ k: "camera", fmt: "camera", target: { kind: "camera", camera: CAMERA, param: "focal_mm" } }],
      inputs: [
        { id: "core", at: 0.3 },
        { id: "metals", at: 0.7, kind: "mat" },
      ],
      outputs: [{ id: "out", at: 0.5, kind: "post" }],
    },
    { id: "out", title: "Output · AgX", tag: "out", kind: "scene", x: 442, y: 100, w: 150, block: "post:", rows: [{ k: "exposure", fmt: "ev", target: { kind: "post", param: "exposure_ev" } }], inputs: [{ id: "in", at: 0.5, kind: "post" }] },
  ],
  edges: [
    { from: "core.out", to: "scene.core", kind: "geo", width: 1.6 },
    { from: "metals.out", to: "scene.metals", kind: "mat", width: 1.6 },
    { from: "scene.out", to: "out.in", kind: "post", width: 1.6 },
  ],
};

export function buildWayfarer(scripts: Scripts): { document: SceneDocument; acts: Act[] } {
  const k = kit();
  const bindings: ScriptBinding[] = [];
  object(k, "scene_root", "root", { name: "Scene Root" }, {});
  k.objects[0].parent = null;

  addMaterials(k, scripts[PALETTE], bindings);
  const ids = ["act1", "act2", "act3", "act4"];
  const acts = [canyon(k, ids[0]), dunes(k, ids[1], ACT_FRAMES), coast(k, ids[2], ACT_FRAMES * 2), reef(k, ids[3], ACT_FRAMES * 3)];
  ids.forEach((id, i) => stage(k, id, i, ids.length));
  carryCore(k, acts);
  addCamera(k, acts);
  addLights(k, acts);

  const post = `post: {`;
  const ao = bound(scripts, post, "ao", { kind: "post", param: "ao" });
  const exposure = bound(scripts, post, "exposureEv", { kind: "post", param: "exposure_ev" });
  bindings.push(ao.binding, exposure.binding);

  const used = new Set(k.objects.map((o) => o.material));
  const document: SceneDocument = {
    id: SEED_ID,
    name: "Wayfarer: A Mechanical Evolution",
    template: "wayfarer",
    render_asset: "assets/wayfarer.jpg",
    verify_asset: null,
    thumb_position: "50% 50%",
    updated: "now",
    loc: 0,
    tris: k.objects.reduce((total, o) => total + (o.geometry ? triangles(o.geometry) : 0), 0),
    default_selection: CAMERA,
    main_script: MAIN,
    graph_file: "wayfarer.dag",
    objects: k.objects,
    materials: k.materials.filter((m) => used.has(m.id)),
    post: { ao: ao.value as number, ao_enabled: true, exposure_ev: exposure.value as number, tonemap: "agx" },
    render: { path_tracer: true, shading: "path_trace", spp: 64, max_spp: 256, bounces: 6 },
    timeline: { fps: FPS, frames: FRAMES, markers: acts.map((_, i) => i * ACT_FRAMES), tracks: k.tracks },
    scripts: SCRIPT_FILES.map((name) => ({ name, source: scripts[name] })),
    bindings,
    graph: GRAPH,
    environment: environment(acts),
    active_camera: CAMERA,
  };
  document.loc = lineCount(document);
  return { document, acts };
}

/** The lens each act asks the path tracer for, with the focus distance measured from the camera at `eye`. */
export function filmLens(acts: Act[], frame: number, eye: Vec3) {
  const { film } = acts[Math.min(acts.length - 1, Math.floor(frame / ACT_FRAMES))];
  return { aperture: film.aperture, focusDistance: Math.hypot(...film.focus.map((v, i) => v - eye[i])) };
}

/** The seed file, with scripts listed by name as the other samples do. */
export function seedFile(scripts: Scripts) {
  const document = { ...buildWayfarer(scripts).document, scripts: [] };
  return {
    branch: "main",
    script_files: [...SCRIPT_FILES],
    main_branch_script: null,
    document,
    threads: [{ id: "thread_main", title: "Wayfarer" }],
    turns: [],
  };
}

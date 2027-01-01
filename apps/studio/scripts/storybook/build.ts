// Builds the `storybook-kingdom` seed. The seed's script modules are the source of truth for
// every bound value, so the scene and the code users edit can never drift apart.
//
//   node scripts/storybook/generate.mjs

import { lineCount, read } from "../../src/engine/script.ts";
import type { BindingTarget, Graph, Material, SceneDocument, SceneObject, ScriptBinding, Vec3 } from "../../src/engine/types.ts";
import { buildFireflies, buildLamplight, buildSky, buildWater } from "./ambience.ts";
import { buildBook, buildDesk } from "./book.ts";
import { cameraAt, choreograph, type Drawings } from "./choreography.ts";
import { buildBack, buildFar, buildGate, buildGround, buildLanterns, buildMid } from "./court.ts";
import { backDrawing, farDrawing, frontDrawing, midDrawing, moonDrawing, spreadDrawing } from "./ink.ts";
import { ACTS, FPS, FRAMES, GATE, INK, INK_DEPTH, LAYERS, type LayerName, MOON } from "./layout.ts";
import { group, type Kit, kit, material, object, svg, unlit } from "./kit.ts";

export const SEED_ID = "storybook-kingdom";
export const SCRIPT_FILES = ["storybook.scene.ts", "storybook.palette.ts", "storybook.lanterns.ts"] as const;
export type Scripts = Record<(typeof SCRIPT_FILES)[number], string>;

const [MAIN, PALETTE, LANTERNS] = SCRIPT_FILES;

/** Palette export name to document material id and display name. */
const BOUND_MATERIALS: [string, string, string][] = [
  ["parchment", "parchment", "Parchment"],
  ["bookLeather", "book_leather", "Book Leather"],
  ["oak", "oak", "Warm Oak"],
  ["sandstone", "sandstone", "Carved Sandstone"],
  ["weatheredStone", "weathered_stone", "Weathered Stone"],
  ["slateRoof", "slate_roof", "Slate Roof"],
  ["terracotta", "terracotta", "Terracotta"],
  ["wroughtIron", "wrought_iron", "Wrought Iron"],
  ["lanternBrass", "lantern_brass", "Lantern Brass"],
  ["cypress", "cypress", "Cypress"],
  ["ivy", "ivy", "Ivy"],
  ["fountainWater", "fountain_water", "Fountain Water"],
];

const METALS = new Set(["wrought_iron", "lantern_brass"]);

/** Lantern export name to light id, display name, place and resting level. */
const LAMPS: [string, string, string, Vec3, number][] = [
  ["fountainGlow", "lamp_fountain", "Fountain Glow", [0, 0.56, 0.42], 0.18],
  ["gateLanternLeft", "lamp_gate_left", "Gate Lantern Left", [-1.08, 1.68, GATE.z + 0.2], 0.2],
  ["gateLanternRight", "lamp_gate_right", "Gate Lantern Right", [1.08, 1.68, GATE.z + 0.2], 0.2],
  ["courtLanternLeft", "lamp_court_left", "Court Lantern Left", [-1.4, 0.95, 0.9], 0.22],
  ["courtLanternRight", "lamp_court_right", "Court Lantern Right", [1.4, 0.95, 0.9], 0.22],
  ["hallWindowSpill", "lamp_door", "Hall Window Spill", [0, 0.9, -1.2], 0.22],
];

function bound(scripts: Scripts, script: keyof Scripts, block: string, name: string, target: BindingTarget) {
  const binding: ScriptBinding = { script, block, key: name, min_decimals: 0, target };
  const value = read(scripts[script], binding);
  if (value === null) throw new Error(`${script}: no \`${name}\` in \`${block}\``);
  return { binding, value };
}

function addMaterials(k: Kit, scripts: Scripts, bindings: ScriptBinding[]) {
  for (const [name, id, label] of BOUND_MATERIALS) {
    const block = `export const ${name} `;
    const albedo = bound(scripts, PALETTE, block, "albedo", { kind: "material", material: id, param: "base_color" });
    const rough = bound(scripts, PALETTE, block, "roughness", { kind: "material", material: id, param: "roughness" });
    bindings.push(albedo.binding, rough.binding);
    material(k, id, label, albedo.value as string, {
      roughness: rough.value as number,
      ...(METALS.has(id) && { kind: "metal", metallic: 0.85 }),
      ...(id === "fountain_water" && { emissive: "#24486a", emissive_intensity: 0.25 }),
      // Foliage keeps a little of its green once only lanterns and moonlight are left.
      ...((id === "ivy" || id === "cypress") && { emissive: "#1d3a2a", emissive_intensity: 0.3 }),
    });
  }

  const flat = (id: string, name: string, color: string, roughness = 0.82) => material(k, id, name, color, { roughness });
  flat("sandstone_warm", "Warm Sandstone", "#cfae87");
  flat("grout_stone", "Grout", "#6f6052", 0.9);
  flat("oak_dark", "Shaded Oak", "#70462a", 0.55);
  flat("page_edge", "Page Edge", "#d6c29a", 0.9);
  flat("door_wood", "Door Oak", "#5f3522", 0.6);
  flat("far_stone", "Distant Stone", "#8b8a8c");
  flat("far_slate", "Distant Slate", "#34465f", 0.7);
  unlit(k, "far_hills", "Distant Hills", "#1f2c4b");
  flat("slate_shadow", "Slate Shadow", "#2e3c54", 0.6);
  flat("wax", "Candle Wax", "#efe0bd", 0.6);
  flat("inkwell_glass", "Inkwell Glass", "#1c2733", 0.12);
  flat("quill_feather", "Quill Feather", "#e6dac0", 0.8);
  flat("quill_shaft", "Quill Shaft", "#a98757", 0.5);

  const glow = (id: string, name: string, color: string, light: string, strength: number) =>
    material(k, id, name, color, { emissive: light, emissive_intensity: strength, roughness: 0.4 });
  glow("lantern_glow", "Lantern Glass", "#ffcf75", "#f5a642", 3.4);
  glow("window_glow", "Leaded Glass", "#f2b254", "#f29b36", 2.1);
  glow("flame", "Candle Flame", "#ffd98c", "#ffa63d", 3.2);
  glow("firefly", "Firefly", "#ffb84a", "#f5a642", 2.4);
  glow("star", "Star", "#fff1cf", "#ffe7b0", 2.6);
  glow("moonstone", "Moon", "#ffeec2", "#ffe2a4", 1.35);
  glow("droplet", "Droplet", "#a9c6da", "#6f9fc4", 0.55);
  glow("ripple", "Ripple", "#b9d6e4", "#86b8d6", 0.45);

  unlit(k, "ink", "Walnut Ink", INK);
  const wash = (id: string, name: string, gradient: string) => unlit(k, id, name, "#ffffff", { textures: { albedo: gradient } });
  wash("lantern_halo", "Lantern Halo", "radial-gradient(#ffcf7566 0%, #f5a64230 26%, #f5a64200 68%)");
  wash("lamp_pool", "Lamplight", "radial-gradient(#ffb85a52 0%, #f5a64226 40%, #f5a64200 70%)");
  wash("moon_halo", "Moon Halo", "radial-gradient(#ffe7b055 0%, #ffe7b01c 32%, #ffe7b000 70%)");
  wash("horizon_glow", "Horizon Glow", "radial-gradient(#4a5f8fd0 0%, #33456f80 38%, #2b3d6300 70%)");
  wash("court_haze", "Court Haze", "radial-gradient(#b8763c55 0%, #8a5a4420 40%, #8a5a4400 70%)");
  wash("soft_shadow", "Desk Shadow", "radial-gradient(#1c0f07a0 0%, #1c0f0780 42%, #1c0f0700 70%)");
  wash("gutter", "Gutter Shade", "linear-gradient(90deg, #6b4a2a00 0%, #6b4a2a33 40%, #4a2f1a80 50%, #6b4a2a33 60%, #6b4a2a00 100%)");
}

function addRig(k: Kit, scripts: Scripts, bindings: ScriptBinding[]) {
  const light = (id: string, name: string, at: Vec3, props: NonNullable<SceneObject["light"]>) =>
    object(k, id, "light", { at, name }, { light: props });
  light("softbox_key", "Softbox_Key", [-5, 7.5, 4.5], { intensity: 1.3, kelvin: 4600, kind: "directional", target: [0, 0, 0] });
  light("desk_fill", "Desk_Fill", [4, 3.5, 5], { intensity: 0.42, kelvin: 3400, kind: "directional", target: [0, 0, 0] });
  light("moon_rim", "Moon_Rim", [3.5, 4.5, -5], { intensity: 0.5, kelvin: 9000, color: "#8fa9e0", kind: "directional", target: [0, 0.4, 0] });
  for (const [name, id, label, at, level] of LAMPS) {
    const kelvin = bound(scripts, LANTERNS, `export const ${name} `, "kelvin", { kind: "light", light: id, param: "kelvin" });
    bindings.push(kelvin.binding);
    light(id, label, at, { intensity: level, kelvin: kelvin.value as number, kind: "point" });
  }

  const start = cameraAt(0);
  object(k, "story_camera", "camera", { at: start.position, name: "Story_Camera" }, {
    camera: { focal_mm: 85, aperture: 16, iso: 100, target: start.target, near: 0.05, far: 120 },
  });
}

function popLayer(k: Kit, name: LayerName, label: string, drawing: Drawings[LayerName]) {
  const layer = LAYERS[name];
  group(k, `pop_${name}`, {
    name: `Pop_Up_${label}`,
    at: [0, layer.lift, layer.flatZ],
    turn: [-90, 0, 0],
    size: [layer.flatScale, layer.flatScale, layer.flatScale],
  });
  svg(k, `ink_${name}`, { src: drawing.src, width: drawing.width, anchor: [0.5, 1] }, { parent: `pop_${name}`, name: `Ink_${label}`, size: [1, 1, INK_DEPTH] });
}

const GRAPH: Graph = {
  nodes: [
    {
      id: "ink",
      title: "InkSpread",
      tag: "2d",
      kind: "geo",
      x: 24,
      y: 40,
      w: 168,
      block: "export default studioScene",
      rows: [{ k: "acts", v: "4" }, { k: "seconds", v: "24" }],
      outputs: [{ id: "out", at: 0.5 }],
    },
    {
      id: "stone",
      title: "CourtStone",
      tag: "mat",
      kind: "mat",
      x: 24,
      y: 170,
      w: 168,
      block: "export default studioScene",
      rows: [
        { k: "sandstone", fmt: "color", target: { kind: "material", material: "sandstone", param: "base_color" } },
        { k: "slate", fmt: "color", target: { kind: "material", material: "slate_roof", param: "base_color" } },
      ],
      outputs: [{ id: "out", at: 0.5, kind: "mat" }],
    },
    {
      id: "scene",
      title: "LanternCourt",
      tag: "rig",
      kind: "scene",
      x: 232,
      y: 100,
      w: 170,
      block: "export default studioScene",
      rows: [{ k: "camera", fmt: "camera", target: { kind: "camera", camera: "story_camera", param: "focal_mm" } }],
      inputs: [
        { id: "ink", at: 0.3 },
        { id: "stone", at: 0.7, kind: "mat" },
      ],
      outputs: [{ id: "out", at: 0.5, kind: "post" }],
    },
    {
      id: "out",
      title: "Output · AgX",
      tag: "out",
      kind: "scene",
      x: 442,
      y: 100,
      w: 150,
      block: "post:",
      rows: [{ k: "exposure", fmt: "ev", target: { kind: "post", param: "exposure_ev" } }],
      inputs: [{ id: "in", at: 0.5, kind: "post" }],
    },
  ],
  edges: [
    { from: "ink.out", to: "scene.ink", kind: "geo", width: 1.6 },
    { from: "stone.out", to: "scene.stone", kind: "mat", width: 1.6 },
    { from: "scene.out", to: "out.in", kind: "post", width: 1.6 },
  ],
};

/** A rough triangle count, for the header readout. */
function triangles(objects: SceneObject[]): number {
  return objects.reduce((total, o) => {
    const g = o.geometry;
    if (!g) return total;
    switch (g.type) {
      case "box":
        return total + (g.bevel ? 188 : 12);
      case "sphere":
        return total + 960;
      case "cylinder":
        return total + 192;
      case "torus":
        return total + 1536;
      case "lathe":
        return total + (g.points.length - 1) * g.segments * 2;
      case "plane":
        return total + 2;
      default:
        return total + 48;
    }
  }, 0);
}

export function buildStorybook(scripts: Scripts): SceneDocument {
  const k = kit();
  const bindings: ScriptBinding[] = [];
  object(k, "scene_root", "root", { name: "Scene Root", parent: null as unknown as string }, {});
  k.objects[0].parent = null;

  addMaterials(k, scripts, bindings);
  addRig(k, scripts, bindings);
  buildDesk(k);
  buildBook(k);

  const drawings: Drawings = {
    spread: spreadDrawing(),
    front: frontDrawing(),
    mid: midDrawing(),
    back: backDrawing(),
    far: farDrawing(),
    moon: moonDrawing(MOON.radius),
  };
  popLayer(k, "far", "Spires", drawings.far);
  popLayer(k, "back", "Turrets", drawings.back);
  popLayer(k, "mid", "Fountain", drawings.mid);
  popLayer(k, "front", "Gate", drawings.front);

  buildGround(k);
  buildFar(k);
  buildBack(k);
  buildMid(k);
  buildGate(k);
  buildLanterns(k);
  buildWater(k);
  buildFireflies(k);
  buildSky(k);
  buildLamplight(k);
  choreograph(k, drawings);

  const post = `post: {`;
  const ao = bound(scripts, MAIN, post, "ao", { kind: "post", param: "ao" });
  const exposure = bound(scripts, MAIN, post, "exposureEv", { kind: "post", param: "exposure_ev" });
  bindings.push(ao.binding, exposure.binding);

  const used = new Set(k.objects.map((o) => o.material).concat(k.objects.map((o) => o.text?.material)));
  const materials: Material[] = k.materials.filter((m) => used.has(m.id));

  const document: SceneDocument = {
    id: SEED_ID,
    name: "The Lantern Court",
    template: "storybook",
    render_asset: "assets/storybook.jpg",
    verify_asset: null,
    thumb_position: "50% 50%",
    updated: "now",
    loc: 0,
    tris: triangles(k.objects),
    default_selection: "story_camera",
    main_script: MAIN,
    graph_file: "lantern_court.dag",
    objects: k.objects,
    materials,
    post: { ao: ao.value as number, ao_enabled: true, exposure_ev: exposure.value as number, tonemap: "agx" },
    render: { path_tracer: true, shading: "path_trace", spp: 64, max_spp: 256, bounces: 4 },
    timeline: { fps: FPS, frames: FRAMES, markers: [ACTS.ink, ACTS.popUp, ACTS.stone, ACTS.crane], tracks: k.tracks },
    scripts: SCRIPT_FILES.map((name) => ({ name, source: scripts[name] })),
    bindings,
    graph: GRAPH,
    environment: { intensity: 1, rotation: 0, cyclorama_color: "#1b2844", reflections: "none" },
    active_camera: "story_camera",
  };
  document.loc = lineCount(document);
  return document;
}

/** The seed file, with scripts listed by name as the other samples do. */
export function seedFile(scripts: Scripts) {
  const document = { ...buildStorybook(scripts), scripts: [] };
  return {
    branch: "main",
    script_files: [...SCRIPT_FILES],
    main_branch_script: null,
    document,
    threads: [{ id: "thread_main", title: "The Lantern Court" }],
    turns: [],
  };
}

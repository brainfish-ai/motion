import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rowLabel, rowValue } from "../components/nodes/graph";
import { Studio } from "../engine/engine";
import { SHADING_LABELS } from "../engine/format";
import { loadSeed } from "../engine/seeds";
import type { Command, Geometry, Material, SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { compileScene } from "./compile";
import { cycloramaSheet, engineGeometry, facetedBox, revolve } from "./geometry";
import { contactDiscs } from "./grounding";
import { assetsOf, diffScene } from "./renderer";
import { addShape } from "./shapes";
import { decalPlacement, prepareTextures, textureEdge } from "./textures";

/** A label band like the one round a contour bottle, as `[radius, height]`. */
const BAND: [number, number][] = [
  [0.1257, -0.068], [0.1268, -0.05], [0.1278, -0.032], [0.1282, -0.014], [0.1284, 0.003],
  [0.1281, 0.02], [0.1274, 0.038], [0.1262, 0.054], [0.1251, 0.068],
];
const WRAP_RECT: [number, number, number, number] = [0.16, 0, 0.84, 1];

const material = (id: string, extra: Partial<Material> = {}): Material => ({
  id,
  name: id,
  kind: "physical",
  base_color: "#c8101e",
  metallic: 0,
  roughness: 0.4,
  anisotropy: 0,
  ...extra,
});

const mesh = (id: string, geometry: Geometry, materialId: string, position: Vec3): SceneObject => ({
  id,
  name: id,
  kind: "mesh",
  parent: "scene_root",
  visible: true,
  locked: false,
  material: materialId,
  geometry,
  transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
});

const cube = (size: number): Geometry => ({ type: "box", size: [size, size, size] });

/** The empty stage with a plinth, ice on it, and the given extras. */
function stage(extra: SceneObject[] = []): SceneDocument {
  const doc = structuredClone(loadSeed("empty-studio")!.document);
  doc.materials.push(material("stone"), material("ice", { transmission: 0.9, ior: 1.31 }));
  doc.objects.push(
    mesh("plinth", { type: "cylinder", radius: 0.46, height: 0.14 }, "stone", [0, 0.07, 0]),
    mesh("ice_on_plinth", cube(0.12), "ice", [0.2, 0.2, 0.1]),
    ...extra,
  );
  return doc;
}

describe("label textures", () => {
  it("picks the smallest stored edge that keeps the pixels", () => {
    expect([512, 1024, 1025, 2048, 4096, 9000].map((n) => textureEdge(n))).toEqual([1024, 1024, 2048, 2048, 4096, 4096]);
  });

  it("sizes the composite to the decal and keeps the rect in UV terms", () => {
    const placed = decalPlacement({ width: 4096, height: 1024 }, WRAP_RECT);
    expect([placed.width, placed.height]).toEqual([4096, 1024]);
    expect(placed.x).toBeCloseTo(655.36);
    expect(placed.w).toBeCloseTo(2785.28);
    expect([placed.y, placed.h]).toEqual([0, 1024]);
    // v runs from the top, so the upper half of the surface is the upper half of the image.
    expect(decalPlacement({ width: 800, height: 200 }, [0, 0, 1, 0.5])).toMatchObject({ y: 0, h: 512, width: 1024 });
  });

  it("shows a 4:1 wrap label at 4:1 on the band, although the composite looks squeezed", () => {
    const radius = BAND.reduce((sum, [r]) => sum + r, 0) / BAND.length;
    const tall = BAND.slice(1).reduce((sum, [r, y], i) => sum + Math.hypot(r - BAND[i][0], y - BAND[i][1]), 0);
    const wide = (WRAP_RECT[2] - WRAP_RECT[0]) * 2 * Math.PI * radius;
    expect(wide / tall).toBeGreaterThan(3.9);
    expect(wide / tall).toBeLessThan(4.1);
    const placed = decalPlacement({ width: 4096, height: 1024 }, WRAP_RECT);
    expect(placed.w / placed.h).toBeLessThan(3);
  });

  it("keeps the label upright: u grows to the right at the front and v starts at the top", () => {
    const { positions, uvs } = revolve(BAND, 64);
    const at = (u: number, v: number) => {
      let best = 0;
      let distance = Infinity;
      for (let i = 0; i < uvs.length / 2; i++) {
        const d = Math.hypot(uvs[i * 2] - u, uvs[i * 2 + 1] - v);
        if (d < distance) [best, distance] = [i, d];
      }
      return [positions[best * 3], positions[best * 3 + 1], positions[best * 3 + 2]];
    };
    const front = at(0.5, 0.5);
    expect(front[2]).toBeGreaterThan(0.12);
    expect(at(0.6, 0.5)[0]).toBeGreaterThan(front[0]);
    expect(at(0.5, 0)[1]).toBeCloseTo(0.068);
    expect(at(0.5, 1)[1]).toBeCloseTo(-0.068);
  });
});

describe("compositing", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Stands in for the browser's images and canvases, recording what is drawn. */
  function browser(sizes: Record<string, [number, number]>) {
    const drawn: { canvas: [number, number]; image: string; at: number[] }[] = [];
    vi.stubGlobal("fetch", async (url: string) => ({ blob: async () => url }));
    vi.stubGlobal("createImageBitmap", async (url: string) => ({ url, width: sizes[url][0], height: sizes[url][1] }));
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          toDataURL: () => `data:composite,${canvas.width}x${canvas.height}`,
          getContext: () => ({
            drawImage: (image: { url: string }, ...at: number[]) =>
              drawn.push({ canvas: [canvas.width, canvas.height], image: image.url, at }),
            fillRect: () => undefined,
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => undefined,
          }),
        };
        return canvas;
      },
    });
    return drawn;
  }

  it("draws a 4096 label into its rect and stores it at 4096, leaving small maps at 1024", async () => {
    const drawn = browser({ "label-4096": [4096, 1024], "small-normal": [512, 512] });
    const doc = stage();
    doc.materials.push(material("label_a", { textures: { decal: "label" }, decal_rect: WRAP_RECT }));
    doc.materials.push(material("wet", { textures: { normal: "normal" } }));
    const library = await prepareTextures(doc, async (path) => (path === "label" ? "label-4096" : "small-normal"));

    const label = drawn.find((d) => d.image === "label-4096")!;
    expect(label.canvas).toEqual([4096, 1024]);
    expect(label.at.map((n) => Math.round(n))).toEqual([655, 0, 2785, 1024]);
    const size = (name: string) => library.textures[name].size;
    expect(size(library.materials.get("label_a")!.map!)).toBe(4096);
    expect(size(library.materials.get("wet")!.normal!)).toBe(1024);
  });
});

describe("grounding see-through objects", () => {
  it("puts a disc where each one rests", () => {
    const doc = stage([
      mesh("ice_on_floor", cube(0.1), "ice", [0.8, 0.05, 0.3]),
      mesh("ice_in_air", cube(0.1), "ice", [0.8, 0.6, -0.3]),
      mesh("droplet", { type: "sphere", radius: 0.005 }, "ice", [0, 0.145, 0.3]),
    ]);
    const discs = contactDiscs(doc);
    expect(discs.map((d) => d.id)).toEqual(["ice_on_plinth", "ice_on_floor"]);
    expect(discs[0].position[1]).toBeCloseTo(0.142);
    expect(discs[1].position[1]).toBeCloseTo(0.002);
    expect(discs[0].diameter).toBeCloseTo(0.12 * 2.4);
  });

  it("is part of the ambient occlusion setting and of the final mode only", () => {
    const doc = stage();
    const discs = (d: SceneDocument, options = {}) =>
      Object.keys(compileScene(d, { aspect: 16 / 9, ...options }).nodes!).filter((id) => id.startsWith("__contact_"));
    expect(discs(doc)).toEqual(["__contact_ice_on_plinth"]);
    expect(discs(doc, { shading: "lit" })).toEqual([]);
    expect(discs(doc, { quality: "preview" })).toEqual([]);
    expect(discs({ ...doc, post: { ...doc.post, ao_enabled: false } })).toEqual([]);
  });

  it("does not count its generated gradient as a download", () => {
    const scene = compileScene(stage(), { aspect: 16 / 9 }) as unknown as Record<string, unknown>;
    expect(Object.keys(scene.textures as object)).toContain("__contact");
    expect(assetsOf(scene).textures).not.toContain("__contact");
  });
});

/** The validator of the engine build the app draws with. */
async function validate(scene: object) {
  // Prefer the in-repo package path; fall back to the hoisted workspace install.
  const candidates = [
    new URL("../../../../packages/core/wasm/webgl/", import.meta.url),
    new URL("../../../../node_modules/@motion-sdk/core/wasm/webgl/", import.meta.url),
    new URL("../../../node_modules/@motion-sdk/core/wasm/webgl/", import.meta.url),
  ];
  const root = candidates.find((url) => existsSync(fileURLToPath(new URL("motion_sdk.js", url))));
  if (!root) throw new Error("WebGL wasm bundle not found; run scripts/build-wasm.sh webgl");
  const engine = await import(new URL("motion_sdk.js", root).href);
  await engine.default({ module_or_path: await readFile(new URL("motion_sdk_bg.wasm", root)) });
  return JSON.parse(engine.validate(JSON.stringify(scene), true)) as { issues: { severity: string }[] };
}

describe("lighting and materials", () => {
  type Lights = Record<string, Record<string, { cast_shadows?: boolean }>>;
  const casters = (doc: SceneDocument) => {
    const scene = compileScene(doc, { aspect: 16 / 9 }) as unknown as { lighting: { lights: Lights } };
    return Object.entries(scene.lighting.lights)
      .filter(([, light]) => Object.values(light)[0].cast_shadows)
      .map(([id]) => id);
  };

  it("asks for exactly one shadow, from the key or the next light that can cast", () => {
    const studio = new Studio(loadSeed("empty-studio")!);
    studio.dispatch({ type: "AddLight", id: "accent", kind: "area", position: [2, 2, -1] });
    expect(casters(studio.document)).toEqual(["softbox_key"]);
    studio.dispatch({ type: "SetVisibility", object: "softbox_key", visible: false });
    expect(casters(studio.document)).toHaveLength(1);
    for (const light of studio.document.objects.filter((o) => o.light)) {
      studio.dispatch({ type: "SetLight", id: light.id, kind: "point" });
    }
    expect(casters(studio.document)).toEqual([]);
  });

  it("passes normal strength and keeps material values in the engine's ranges", () => {
    const doc = stage();
    doc.materials.push(
      material("wet", { textures: { normal: "n" }, normal_scale: 0.4, roughness: 1.4, ior: 0.5, clearcoat: 2 }),
    );
    doc.objects.push(mesh("bead", cube(0.1), "wet", [0, 1, 0]));
    const library = {
      textures: { normal_1: { src: "data:," } },
      materials: new Map([["wet", { normal: "normal_1" }]]),
      sky: null,
      svgs: new Map<string, string>(),
      missing: [],
    };
    const materials = compileScene(doc, { aspect: 16 / 9, library }).materials as Record<string, Record<string, unknown>>;
    expect(materials.m_wet).toMatchObject({ normal_scale: 0.4, roughness: 1, ior: 1, clearcoat: 1 });
  });

  it("sends a see-through material's edits to the engine unchanged, as a live patch", () => {
    const ice = { transmission: 0.86, ior: 1.31, clearcoat: 0.4, clearcoat_roughness: 0.28 };
    const scene = (roughness: number) => {
      const doc = stage();
      Object.assign(doc.materials.find((m) => m.id === "ice")!, ice, { roughness });
      return compileScene(doc, { aspect: 16 / 9 }) as unknown as Record<string, unknown>;
    };
    expect(diffScene(scene(0.3), scene(0.12))).toEqual([
      {
        op: "replace",
        path: "/materials/m_ice",
        value: { color: "#c8101e", roughness: 0.12, metalness: 0, ...ice },
      },
    ]);
  });

  it("compiles faceted ice, rounded boxes and grounding into a scene the engine accepts", async () => {
    const doc = stage([
      mesh("rough", { type: "box", size: [0.1, 0.1, 0.1], bevel: 0.02, irregularity: 0.4, seed: 7 }, "ice", [-0.2, 0.19, 0]),
      mesh("round", { type: "box", size: [0.1, 0.1, 0.1], bevel: 0.2 }, "ice", [0, 0.19, 0.25]),
    ]);
    const scene = compileScene(doc, { aspect: 16 / 9 });
    const errors = async (input: object) => (await validate(input)).issues.filter((i) => i.severity === "error");
    expect(await errors(scene)).toEqual([]);
    // Proof the validator is real: it rejects a field the engine does not have.
    expect(await errors({ ...scene, nodes: { a: { contact_shadow: {} } } })).not.toEqual([]);
  });
});

describe("procedural blocks", () => {
  it("fills exactly the box it replaces, and is repeatable per seed", () => {
    const size: Vec3 = [0.12, 0.1, 0.14];
    const block = facetedBox(size, 0.02, 0.5, 4);
    for (let axis = 0; axis < 3; axis++) {
      const along = block.positions.filter((_, i) => i % 3 === axis);
      expect(Math.max(...along) - Math.min(...along)).toBeCloseTo(size[axis], 5);
    }
    expect(facetedBox(size, 0.02, 0.5, 4).positions).toEqual(block.positions);
    expect(facetedBox(size, 0.02, 0.5, 5).positions).not.toEqual(block.positions);
  });

  it("uses the engine's rounded box for a plain bevel", () => {
    expect(engineGeometry({ type: "box", size: [0.2, 0.1, 0.2], bevel: 0.2 }).geometry).toEqual({
      rounded_box: { radius: 0.05, size: [0.2, 0.1, 0.2] },
    });
    expect(engineGeometry(cube(0.2)).geometry).toEqual({ box: { size: [0.2, 0.2, 0.2] } });
    expect(cycloramaSheet(2, 2, 2, 1).positions.length).toBeGreaterThan(0);
  });

  it("adds a different ice cube each time", () => {
    const studio = new Studio(loadSeed("empty-studio")!);
    for (let i = 0; i < 2; i++) for (const command of addShape(studio.document, "ice").commands) studio.dispatch(command);
    const seeds = studio.document.objects.flatMap((o) => (o.geometry?.type === "box" ? [o.geometry.seed] : []));
    expect(seeds).toEqual([1, 2]);
  });
});

describe("viewport mode names", () => {
  it("never claims path tracing or samples, and still reads saved `path_trace` scenes", () => {
    expect(Object.values(SHADING_LABELS)).toEqual(["Solid", "Lit", "Final (raster)"]);
    const studio = new Studio(loadSeed("empty-studio")!);
    expect(studio.document.render.shading).toBe("path_trace");
    const commands: Command[] = [
      { type: "SetRenderParam", param: "shading", value: "lit" },
      { type: "SetRenderParam", param: "shading", value: "path_trace" },
    ];
    for (const command of commands) studio.dispatch(command);
    expect(studio.snapshot().undo).toContain("Set render shading → Final (raster)");
    const row = { k: "spp", fmt: "spp" as const };
    expect([rowLabel(row), rowValue(studio.document, row).text]).toEqual(["mode", "Final (raster)"]);
  });
});

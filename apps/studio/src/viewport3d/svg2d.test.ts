import { describe, expect, it } from "vitest";
import { Studio } from "../engine/engine";
import { loadSeed } from "../engine/seeds";
import { compileScene, emptyLibrary } from "./compile";
import { assetsOf, diffScene } from "./renderer";
import { evaluate } from "./timeline";

const INLINE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path id="bar" d="M10 50 L90 50"/></svg>`;

function build2dDoc() {
  const studio = new Studio(loadSeed("empty-studio")!);
  studio.dispatch({
    type: "SetActiveCamera",
    id: "camera_hero",
    position: [0, 0, 8],
    target: [0, 0, 0],
    projection: "orthographic",
    ortho_height: 4.5,
  });
  studio.dispatch({
    type: "AddMaterial",
    id: "backdrop_mat",
    label: "Backdrop",
  });
  studio.dispatch({
    type: "UpdateMaterial",
    id: "backdrop_mat",
    unlit: true,
    textures: { albedo: "watercolor(0.3, 7)" },
  });
  studio.dispatch({
    type: "AddObject",
    id: "backdrop",
    label: "Backdrop",
    geometry: { type: "plane", size: [10, 6] },
    material_id: "backdrop_mat",
  });
  studio.dispatch({
    type: "AddObject",
    id: "logo",
    label: "Logo",
    svg: { src: "assets/logo.svg", width: 2.2 },
    layer: 4,
    clip: { rect: [2.5, 1.5], radius: 0.1 },
    opacity: 0.8,
    color: "#ffffff",
    with: { bar: { opacity: 0.7 } },
  });
  studio.dispatch({
    type: "AddObject",
    id: "title",
    label: "Title",
    text: { content: "Studio 2D", font: "inter_bold", size: 0.65, align: "center" },
    layer: 8,
  });
  studio.dispatch({
    type: "AddObject",
    id: "stroke",
    label: "Stroke",
    geometry: { type: "shape", line: [[-2, 0], [2, 0]], stroke: 0.08, round: true, trim: [0, 0.25] },
    layer: 2,
  });
  studio.dispatch({ type: "SetKeyframe", object_id: "stroke", property: "trim_end", frame: 0, value: 0, easing: "ease_out" });
  studio.dispatch({ type: "SetKeyframe", object_id: "stroke", property: "trim_end", frame: 24, value: 1, easing: "hold" });
  studio.dispatch({ type: "SetKeyframe", object_id: "logo#bar", property: "pos.x", frame: 0, value: 0, easing: "linear" });
  studio.dispatch({ type: "SetKeyframe", object_id: "logo#bar", property: "pos.x", frame: 24, value: 0.5, easing: "ease_in_out" });
  studio.dispatch({ type: "SetKeyframe", object_id: "title", property: "opacity", frame: 0, value: 0, easing: "linear" });
  studio.dispatch({ type: "SetKeyframe", object_id: "title", property: "opacity", frame: 24, value: 1, easing: "linear" });
  studio.dispatch({ type: "SetKeyframe", object_id: "camera_hero", property: "cam.ortho_height", frame: 0, value: 4, easing: "linear" });
  studio.dispatch({ type: "SetKeyframe", object_id: "camera_hero", property: "cam.ortho_height", frame: 24, value: 6, easing: "linear" });
  studio.dispatch({
    type: "SetShots",
    shots: [
      {
        name: "Intro",
        duration: 1.5,
        easing: "ease_out",
        transition: { wipe: { angle: 0, duration: 0.3 } },
        motion_blur: { samples: 4, shutter: 0.5 },
      },
      { name: "End", duration: 1.5 },
    ],
  });
  return studio.document;
}

describe("SVG & 2D viewport compilation", () => {
  it("inlines svg assets, compiles ortho camera without dof, shots, and 0.8.0 engine timeline tracks", () => {
    const doc = build2dDoc();
    const lib = { ...emptyLibrary(), svgs: new Map([["assets/logo.svg", INLINE_SVG]]) };
    const scene = compileScene(doc, { aspect: 16 / 9, library: lib }) as Record<string, any>;

    expect(scene.camera.projection).toBe("orthographic");
    expect(scene.camera.ortho_height).toBe(4.5);
    expect(scene.post?.dof).toBeUndefined();
    const backdropMat = scene.materials.m_backdrop_mat ?? scene.materials.m_backdrop_mat__open;
    expect(backdropMat.unlit).toBe(true);
    expect(scene.nodes.logo.svg.src).toBe(INLINE_SVG);
    expect(scene.nodes.logo.layer).toBe(4);
    expect(scene.nodes.logo.clip).toEqual({ rect: [2.5, 1.5], radius: 0.1 });
    expect(scene.nodes.logo.with).toEqual({ bar: { opacity: 0.7 } });
    expect(scene.nodes.title.text.content).toBe("Studio 2D");
    expect(scene.shots).toHaveLength(2);
    expect(scene.shots[0].easing).toBe("ease_out_cubic");

    // Engine tracks map uses WASM 0.8.0 safe IDs ([A-Za-z0-9_-]{1,64}), easing names, and [x,y,z] triples
    const trackEntries = Object.entries(scene.timeline.tracks as Record<string, any>);
    for (const [id] of trackEntries) {
      expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    }
    const tracks = trackEntries.map(([, v]) => v);
    const trimEnd = tracks.find((t) => t.target === "stroke" && t.property === "trim_end");
    expect(trimEnd).toBeDefined();
    expect(trimEnd.keyframes[0].easing).toBe("ease_out_cubic");
    expect(trimEnd.keyframes[1].easing).toEqual({ steps: 1 });
    const barPos = tracks.find((t) => t.target === "logo#bar" && t.property === "position");
    expect(barPos).toBeDefined();
    expect(Array.isArray(barPos.keyframes[0].value)).toBe(true);
    expect(barPos.keyframes[1].easing).toBe("ease_in_out_cubic");
  });

  it("skips procedural textures in assetsOf and diffs timeline and shots in diffScene", () => {
    const doc = build2dDoc();
    const lib = { ...emptyLibrary(), svgs: new Map([["assets/logo.svg", INLINE_SVG]]) };
    const a = compileScene(doc, { aspect: 16 / 9, library: lib }) as Record<string, any>;
    expect(assetsOf(a).textures).toEqual([]);

    const b = structuredClone(a);
    b.shots = [{ name: "Solo", duration: 2 }];
    const patches = diffScene(a, b);
    expect(patches.some((p) => p.op === "replace" && p.path === "/shots")).toBe(true);

    const noShots = structuredClone(a);
    delete noShots.shots;
    expect(diffScene(a, noShots).some((p) => p.op === "remove" && p.path === "/shots")).toBe(true);
    expect(diffScene(noShots, a).some((p) => p.op === "add" && p.path === "/shots")).toBe(true);

    const noTimeline = structuredClone(a);
    delete noTimeline.timeline;
    expect(diffScene(noTimeline, a).some((p) => p.op === "add" && p.path === "/timeline")).toBe(true);
    expect(diffScene(a, noTimeline).some((p) => p.op === "remove" && p.path === "/timeline")).toBe(true);
  });

  it("keeps per-axis hold easing when another SVG part axis has an intermediate key", () => {
    const studio = new Studio(loadSeed("empty-studio")!);
    studio.dispatch({ type: "AddObject", id: "logo", svg: { src: INLINE_SVG, width: 2 } });
    studio.dispatch({ type: "SetKeyframe", object_id: "logo#bar", property: "pos.x", frame: 0, value: 0, easing: "hold" });
    studio.dispatch({ type: "SetKeyframe", object_id: "logo#bar", property: "pos.x", frame: 24, value: 1, easing: "linear" });
    studio.dispatch({ type: "SetKeyframe", object_id: "logo#bar", property: "pos.y", frame: 12, value: 0.5, easing: "linear" });
    const scene = compileScene(studio.document, { aspect: 16 / 9, library: emptyLibrary() }) as Record<string, any>;
    const barPos = Object.values(scene.timeline.tracks as Record<string, any>).find(
      (t) => t.target === "logo#bar" && t.property === "position",
    );
    expect(barPos.keyframes[1].value[0]).toBe(0);
    expect(barPos.keyframes[1].value[1]).toBe(0.5);
  });

  it("evaluates opacity and cam.ortho_height without touching engine-driven tracks", () => {
    const doc = build2dDoc();
    const mid = evaluate(doc, 12);
    expect(mid.objects.find((o) => o.id === "title")?.opacity).toBeCloseTo(0.5);
    expect(mid.objects.find((o) => o.id === "camera_hero")?.camera?.ortho_height).toBeCloseTo(5);
  });
});

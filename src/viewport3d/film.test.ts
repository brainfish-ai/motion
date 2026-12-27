import { describe, expect, it, vi } from "vitest";
import { loadSeed } from "../engine/seeds";
import type { Material, SceneDocument, SceneObject, Vec3 } from "../engine/types";
import type { FilmBackend } from "../transport/types";
import { emptyLibrary } from "./compile";
import { defaultFilmSettings, filmFrames, filmOmissions, filmScene } from "./film";

const part = (id: string, position: Vec3, extra: Partial<SceneObject>): SceneObject => ({
  id,
  name: id,
  kind: "mesh",
  parent: "scene_root",
  visible: true,
  locked: false,
  transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
  ...extra,
});

const material = (id: string, extra: Partial<Material> = {}): Material => ({
  id,
  name: id,
  kind: "pbr",
  base_color: "#c9a86a",
  metallic: 0,
  roughness: 0.5,
  anisotropy: 0,
  ...extra,
});

/** Studio lights and backdrop, one lathed body and one see-through ball. */
function document(): SceneDocument {
  const doc = structuredClone(loadSeed("empty-studio")!.document);
  doc.materials.push(material("brass"), material("glass", { opacity: 0.2 }));
  doc.objects.push(
    part("bottle", [0, 0, 0], {
      material: "brass",
      geometry: { type: "lathe", segments: 12, points: [[0, 0], [0.3, 0], [0.3, 0.7], [0, 0.9]] },
    }),
    part("bubble", [0.7, 0.2, 0], { material: "glass", geometry: { type: "sphere", radius: 0.2 } }),
  );
  return doc;
}

describe("film scene", () => {
  it("matches the fixture the Rust tracer is tested with", async () => {
    const { scene } = filmScene(document(), 0, 16 / 9, emptyLibrary());
    await expect(`${JSON.stringify(scene, null, 1)}\n`).toMatchFileSnapshot(
      "../../crates/studio-film/tests/fixtures/scene.json",
    );
  });

  it("leaves post to the tracer and returns the document's exposure", () => {
    const doc = document();
    doc.post.exposure_ev = 1.5;
    const { scene, exposure } = filmScene(doc, 0, 16 / 9, emptyLibrary());
    expect(exposure).toBe(1);
    expect(scene).not.toHaveProperty("post");
  });

  it("drops text and decal sheets, which would trace as blank slabs", () => {
    const doc = document();
    doc.materials.push(material("shadow", { unlit: true, textures: { albedo: "assets/shadow.png" } }));
    doc.objects.push(
      part("shade", [0, 0.01, 0], { material: "shadow", geometry: { type: "plane", size: [1, 1] } }),
      part("title", [0, 1, 0], { kind: "text", text: { content: "Hello", size: 0.3 } }),
    );
    const nodes = filmScene(doc, 0, 16 / 9, emptyLibrary()).scene.nodes as Record<string, object>;
    expect(nodes.shade).not.toHaveProperty("mesh");
    expect(nodes.title).not.toHaveProperty("text");
    expect(nodes.bottle).toHaveProperty("mesh");
    expect(filmOmissions(doc)).toEqual(["text", "image textures"]);
  });

  it("stands a narrow perspective camera in for an orthographic one", () => {
    const doc = document();
    const camera = doc.objects.find((o) => o.camera)!.camera!;
    camera.projection = "orthographic";
    camera.ortho_height = 2;
    camera.target = [0, 0, 0];
    const compiled = filmScene(doc, 0, 16 / 9, emptyLibrary()).scene.camera as unknown as {
      position: Vec3;
      fov: number;
      projection?: string;
    };
    expect(compiled.projection).toBeUndefined();
    const height = 2 * Math.hypot(...compiled.position) * Math.tan((compiled.fov * Math.PI) / 360);
    expect(height).toBeCloseTo(2);
  });
});

describe("film frames", () => {
  const size = { width: 64, height: 36 };
  const load = async () => null;
  const settings = { ...defaultFilmSettings(document()), exposure: 1 };

  it("sends the scene with the exposure offset applied", async () => {
    const render = vi.fn<FilmBackend["render"]>(async () => ({ image: "data:", device: "CPU", denoiser: "atrous" }));
    const open = filmFrames({ render, cancel: vi.fn() }, settings, new AbortController().signal, vi.fn(), vi.fn());
    const source = await open(document(), load, size, "export-a");
    expect(await source.render(12)).toBe("data:");
    const [request] = render.mock.calls[0];
    expect(request).toMatchObject({ job: "export-a", time: 0.5, width: 64, height: 36 });
    expect(request.settings.exposure).toBeCloseTo(document().post.exposure_ev - 0.5 + 1);
  });

  it("rejects the pending frame and cancels the job as soon as it is aborted", async () => {
    const cancel = vi.fn(async () => {});
    const render = () => new Promise<never>(() => {});
    const abort = new AbortController();
    const open = filmFrames({ render, cancel }, settings, abort.signal, vi.fn(), vi.fn());
    const source = await open(document(), load, size, "export-b");
    const pending = source.render(0);
    abort.abort();
    await expect(pending).rejects.toThrow("Export cancelled");
    source.dispose();
    expect(cancel).toHaveBeenCalledWith("export-b");
  });

  it("discards staged frames after a failed frame, and nothing after a finished export", async () => {
    const cancel = vi.fn(async () => {});
    const render = vi.fn<FilmBackend["render"]>(async () => ({ image: "data:", device: "CPU", denoiser: "none" }));
    const open = filmFrames({ render, cancel }, settings, new AbortController().signal, vi.fn(), vi.fn());
    const finished = await open(document(), load, size, "export-c");
    await finished.render(0);
    finished.dispose();
    expect(cancel).not.toHaveBeenCalled();

    render.mockRejectedValueOnce("The GPU could not path trace this scene.");
    const failed = await open(document(), load, size, "export-d");
    await expect(failed.render(0)).rejects.toContain("GPU");
    failed.dispose();
    expect(cancel).toHaveBeenCalledWith("export-d");
  });
});

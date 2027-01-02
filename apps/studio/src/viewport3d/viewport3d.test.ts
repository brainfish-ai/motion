import { describe, expect, it } from "vitest";
import { Studio } from "../engine/engine";
import { loadSeed } from "../engine/seeds";
import type { Command, SceneDocument } from "../engine/types";
import { cameraPose, fittedFov, verticalFov, type View } from "./camera";
import { compileScene, emptyLibrary, usesLiveViewport } from "./compile";
import { kelvinHex } from "./color";
import { exportFrames, videoMimeType } from "./export";
import { cleanProfile, revolve } from "./geometry";
import { dragCommands } from "./interact";
import { diffScene } from "./renderer";
import { addShape } from "./shapes";
import { ease, evaluate, sampleKeys } from "./timeline";

const empty = () => new Studio(loadSeed("empty-studio")!);

function run(studio: Studio, commands: Command[]) {
  for (const command of commands) studio.dispatch(command);
  return studio.document;
}

const withBottle = () => {
  const studio = empty();
  run(studio, addShape(studio.document, "bottle").commands);
  return studio;
};

const view = (doc: SceneDocument): View => {
  const pose = cameraPose(doc);
  return { position: pose.position, target: pose.target, fov: verticalFov(pose.focalMm, 16 / 9), width: 1280, height: 720 };
};

describe("timeline", () => {
  it("eases from the outgoing key and holds the ends", () => {
    const keys = [
      { frame: 10, value: 0, easing: "linear" as const },
      { frame: 20, value: 10, easing: "hold" as const },
      { frame: 30, value: 20 },
    ];
    expect(sampleKeys(keys, 0)).toBe(0);
    expect(sampleKeys(keys, 12.5)).toBe(2.5);
    expect(sampleKeys(keys, 29.9)).toBe(10);
    expect(sampleKeys(keys, 30)).toBe(20);
    expect(sampleKeys(keys, 99)).toBe(20);
    expect([ease("ease_in", 0.5), ease("ease_out", 0.5), ease("ease_in_out", 0.5)]).toEqual([0.25, 0.75, 0.5]);
  });

  it("animates transforms, camera, light and material at fractional frames", () => {
    const studio = withBottle();
    const key = (object_id: string, property: string, frame: number, value: number): Command => ({
      type: "SetKeyframe",
      object_id,
      property,
      frame,
      value,
      easing: "linear",
    });
    const doc = run(studio, [
      key("bottle_1", "rot.y", 0, 0),
      key("bottle_1", "rot.y", 10, 100),
      key("camera_hero", "cam.focal_mm", 0, 50),
      key("camera_hero", "cam.focal_mm", 10, 90),
      key("camera_hero", "cam.target.y", 0, 0.2),
      key("softbox_key", "light.intensity", 0, 0),
      key("softbox_key", "light.intensity", 10, 2),
      key("bottle_1", "material.roughness", 0, 0),
      key("bottle_1", "material.roughness", 10, 1),
    ]);
    const at = evaluate(doc, 2.5);
    const object = (id: string) => at.objects.find((o) => o.id === id)!;
    expect(object("bottle_1").transform.rotation[1]).toBe(25);
    expect(object("camera_hero").camera!.focal_mm).toBe(60);
    expect(object("camera_hero").camera!.target![1]).toBe(0.2);
    expect(object("softbox_key").light!.intensity).toBe(0.5);
    expect(at.materials.find((m) => m.id === "bottle_mat_1")!.roughness).toBe(0.25);
    expect(doc.materials.find((m) => m.id === "bottle_mat_1")!.roughness).toBe(0.12);
  });
});

describe("lenses", () => {
  it("converts focal length to a vertical field of view on a 36 mm sensor", () => {
    expect(verticalFov(50, 16 / 9)).toBeCloseTo(22.895, 2);
    expect(verticalFov(50, 1)).toBeCloseTo(39.598, 2);
  });

  it("keeps the export frame visible in a taller viewport", () => {
    expect(fittedFov(50, 2, 16 / 9)).toBeCloseTo(verticalFov(50, 16 / 9), 6);
    expect(fittedFov(50, 1, 16 / 9)).toBeGreaterThan(verticalFov(50, 16 / 9));
  });

  it("warms at low colour temperatures", () => {
    expect(kelvinHex(2700)).toBe("#ffa757");
    expect(kelvinHex(6600)).toBe("#ffffff");
  });
});

describe("geometry", () => {
  it("revolves a profile with the label facing the camera and normals out", () => {
    const mesh = revolve([[0, 0], [0.2, 0], [0.2, 1], [0, 1]], 8);
    const at = (i: number) => [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
    // The side wall's middle column (u = 0.5) is on +z and its normal points out.
    const front = [...Array(mesh.uvs.length / 2).keys()].find(
      (i) => mesh.uvs[i * 2] === 0.5 && Math.abs(mesh.normals[i * 3 + 1]) < 1e-6,
    )!;
    expect(at(front)[2]).toBeCloseTo(0.2, 6);
    expect(mesh.normals[front * 3 + 2]).toBeCloseTo(1, 6);
    expect(mesh.indices.length % 3).toBe(0);
  });

  it("reads a profile drawn top to bottom the same way up", () => {
    expect(cleanProfile([[0, 1], [0.2, 1], [0.2, 1], [0.2, 0], [0, 0]])).toEqual([[0, 0], [0.2, 0], [0.2, 1], [0, 1]]);
  });
});

describe("scene compilation", () => {
  it("draws the empty stage, and new products, in 3D", () => {
    const studio = withBottle();
    expect(usesLiveViewport(studio.document)).toBe(true);
    expect(usesLiveViewport(loadSeed("architectural-desk-lamp")!.document)).toBe(false);
    const scene = compileScene(studio.document, { aspect: 16 / 9 }) as unknown as Record<string, any>;
    expect(Object.keys(scene.nodes)).toEqual(expect.arrayContaining(["cyclorama_floor", "bottle_1"]));
    expect(scene.nodes.bottle_1.mesh.geometry.model.src).toMatch(/^data:model\/gltf-binary;base64,/);
    expect(scene.materials.m_bottle_mat_1).toMatchObject({ color: "#2f5d46", clearcoat: 1 });
    expect(scene.materials.m_cyclorama__open).toMatchObject({ specular: 0.04, double_sided: true });
    expect(scene.lighting.lights.softbox_key.spot.cast_shadows).toBe(true);
    expect(scene.camera.target).toEqual([0, 0.45, 0]);
    expect(scene.post.dof).toBeUndefined();
    const shallow = run(studio, [{ type: "SetCameraParam", camera: "camera_hero", param: "aperture", value: 2.8 }]);
    const focused = compileScene(shallow, { aspect: 16 / 9 }) as unknown as Record<string, any>;
    expect(focused.post.dof.aperture).toBe(2.8);
    const preview = compileScene(studio.document, { aspect: 1, quality: "preview" }) as unknown as Record<string, any>;
    expect(preview.post.dof).toBeUndefined();
    expect(preview.post.msaa).toBe(1);
  });

  it("binds composited maps and a sky dome from the library", () => {
    const studio = withBottle();
    const doc = run(studio, [{ type: "SetEnvironment", sky_asset: "assets/sky.png", rotation: 90 }]);
    const library = emptyLibrary();
    library.textures = { color_a: { src: "data:image/png;base64,x" }, sky_b: { src: "data:image/png;base64,y" } };
    library.materials.set("bottle_mat_1", { map: "color_a", tinted: true });
    library.sky = { name: "sky_b", average: "#334455" };
    const scene = compileScene(doc, { aspect: 16 / 9, library }) as unknown as Record<string, any>;
    expect(scene.materials.m_bottle_mat_1.map).toEqual({ texture: "color_a" });
    expect(scene.materials.m_bottle_mat_1.color).toBe("#ffffff");
    expect(scene.nodes.__sky.transform.rotation).toEqual([0, 90, 0]);
    expect(Object.keys(scene.textures).sort()).toEqual(["color_a", "sky_b"]);
    expect(scene.lighting.lights.__ambient.ambient.color).toBe("#334455");
  });

  it("patches only what changed", () => {
    const studio = withBottle();
    const before = compileScene(studio.document, { aspect: 1 }) as unknown as Record<string, unknown>;
    studio.dispatch({ type: "SetTransform", object: "bottle_1", rotation: [0, 30, 0] });
    const after = compileScene(studio.document, { aspect: 1 }) as unknown as Record<string, unknown>;
    expect(diffScene(before, after).map((op) => ("path" in op ? op.path : ""))).toEqual(["/nodes/bottle_1"]);
  });
});

describe("viewport interaction", () => {
  it("moves with a drag, and keys the drag when the position is animated", () => {
    const studio = withBottle();
    let doc = studio.document;
    const bottle = doc.objects.find((o) => o.id === "bottle_1")!;
    const [move] = dragCommands(doc, view(doc), bottle, "move", 100, 0, 0);
    expect(move.type).toBe("SetTransform");
    expect((move as { position: number[] }).position[0]).toBeGreaterThan(0.05);
    doc = run(studio, [{ type: "SetKeyframe", object_id: "bottle_1", property: "pos.x", frame: 0, value: 0 }]);
    const keyed = dragCommands(doc, view(doc), bottle, "move", 100, 0, 12);
    expect(keyed.map((c) => c.type)).toEqual(["SetKeyframe", "SetKeyframe", "SetKeyframe"]);
  });
});

describe("adding shapes", () => {
  it("gives each new mesh its own id, material and place", () => {
    const studio = withBottle();
    const second = addShape(studio.document, "bottle");
    expect(second.id).toBe("bottle_2");
    const doc = run(studio, second.commands);
    expect(doc.objects.find((o) => o.id === "bottle_2")!.transform.position[0]).not.toBe(0);
    expect(doc.materials.map((m) => m.id)).toContain("bottle_mat_2");
  });
});

describe("video timing", () => {
  it("samples the timeline at the export frame rate", () => {
    const doc = empty().document;
    expect(exportFrames(doc, 24)).toHaveLength(144);
    const thirty = exportFrames(doc, 30);
    expect(thirty).toHaveLength(180);
    expect(thirty[1]).toBeCloseTo(0.8, 9);
  });

  it("prefers VP9 WebM and falls back to what the system records", () => {
    expect(videoMimeType(() => true)).toBe("video/webm;codecs=vp9");
    expect(videoMimeType((t) => t === "video/mp4")).toBe("video/mp4");
    expect(videoMimeType(() => false)).toBeNull();
  });
});

describe("game projects", () => {
  it("keep their own camera when trailer shots are saved", () => {
    const shot = { name: "Ace", duration: 2, camera: { position: [0, 2, 8] as [number, number, number] } };
    const doc = { ...new Studio(loadSeed("street-tennis")!).document, shots: [shot] };
    expect((compileScene(doc, { aspect: 16 / 9 }) as unknown as { shots?: unknown[] }).shots).toBeUndefined();
  });
});

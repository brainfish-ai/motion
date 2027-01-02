import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { replayFrames, type GameDefinition, type Moment, type ReplayFrame } from "@motion-sdk/game";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import type { SceneDocument, Shot } from "../engine/types";
import { entitiesOf } from "../play/entities";
import { posedDocument } from "../play/posed";
import { loadScripts } from "../play/scripts";
import { project, type View } from "../viewport3d/camera";
import { emptyLibrary } from "../viewport3d/compile";
import { filmScene } from "../viewport3d/film";
import { evaluate } from "../viewport3d/timeline";
import { cameraAt, cameraMove, sampleShot, subjects } from "./moves";
import { halve } from "./picture";
import { duration, secondsLeft } from "./quality";
import { cut } from "./replay";
import { fromShot, momentKind, moveItem, PRESETS, shotsFromMoments, shotTimes, shotWindow, toShot, type TrailerShot } from "./shots";
import { linearRgb, stageScene, type CompiledScene } from "./stage";
import { trackedDocument } from "./tracks";

const moment = (label: string, time: number, seed = 11): Moment => ({ skill: "expert", seed, time, label });

describe("shot list", () => {
  const moments = [
    moment("11 shot rally, point Rook", 20),
    moment("28 shot rally, point Nova", 45),
    moment("Ace from Nova", 60),
    moment("6 shot rally, point Rook", 70),
    moment("Game Rook", 90),
    moment("31 shot rally, point Rook", 110),
    moment("Ace from Rook", 130),
  ];

  it("cuts a varied list and saves the game-winning point for last", () => {
    const shots = shotsFromMoments(moments, 5);
    expect(shots).toHaveLength(5);
    expect(new Set(shots.map((s) => momentKind(s.label))).size).toBeGreaterThanOrEqual(4);
    expect(shots.at(-1)!.label).toBe("Game Rook");
    expect(shots.map((s) => s.label)).toContain("31 shot rally, point Rook");
    expect(new Set(shots.map((s) => s.preset)).size).toBeGreaterThanOrEqual(3);
  });

  it("takes what there is when there are few moments", () => {
    expect(shotsFromMoments(moments.slice(0, 2))).toHaveLength(2);
    expect(shotsFromMoments([])).toEqual([]);
  });

  it("keeps source and preset through a document shot", () => {
    for (const preset of PRESETS) {
      const shot: TrailerShot = { label: "Ace from Nova", duration: 2, preset, source: { skill: "beginner", seed: 12, time: 41.3 }, easing: "ease_in_out" };
      const saved = toShot(shot);
      expect(Object.keys(saved).sort()).toEqual(["duration", "easing", "name"]);
      expect(fromShot(saved)).toEqual(shot);
    }
  });

  it("leaves a shot from elsewhere as it was", () => {
    const authored: Shot = { name: "Wide [take 2]", duration: 3, camera: { position: [0, 2, 8] } };
    const shot = fromShot(authored);
    expect(shot.source).toBeNull();
    expect(toShot(shot)).toEqual(authored);
  });

  it("ends a window just after its moment", () => {
    const [shot] = shotsFromMoments([moment("Ace", 10)]);
    expect(shotWindow(shot!)).toEqual({ start: 8.4, duration: 2 });
    const times = shotTimes(shot!, 12);
    expect(times).toHaveLength(24);
    expect(times[0]).toBeCloseTo(8.4);
    expect(shotWindow({ ...shot!, source: { skill: "expert", seed: 1, time: 0.5 } }).start).toBe(0);
    // Coarser renders take every other picture of the 24 fps replay.
    shotTimes(shot!, 12).forEach((t, i) => expect(t).toBeCloseTo(shotTimes(shot!, 24)[i * 2]!));
  });

  it("cuts any length out of the one replayed window", () => {
    const at = (duration: number, time: number): TrailerShot => ({ label: "Rally", duration, preset: "game", source: { skill: "expert", seed: 11, time } });
    for (const time of [0.5, 3, 41.3]) {
      const full = shotTimes(at(6, time), 24).map((t): ReplayFrame => ({ time: t, pose: new Float32Array(0), ids: [], camera: { position: [0, 0, 0], target: [0, 0, 1], fov: 40 } }));
      for (const length of [0.5, 1, 2.4, 6]) {
        const wanted = shotTimes(at(length, time), 24);
        const got = cut(at(length, time), full);
        expect(got).toHaveLength(wanted.length);
        got.forEach((frame, i) => expect(Math.abs(frame.time - wanted[i]!)).toBeLessThan(1 / 24));
      }
    }
  });

  it("reorders within the list only", () => {
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 2, 3)).toEqual([1, 2, 3]);
  });
});

describe("document with tracks", () => {
  let doc: SceneDocument;
  let frames: ReplayFrame[];
  let replay: (skill: "expert" | "beginner", seed: number, from: number, count: number) => ReplayFrame[];

  beforeAll(async () => {
    doc = loadSeed("street-tennis")!.document;
    const physics = await physicsLibrary.loadPhysics(readFileSync(new URL("../../../../packages/core/wasm/live/motion_sdk_bg.wasm", import.meta.url)));
    const definition = loadScripts(doc.scripts, doc.main_script, {
      "@motion-sdk/game": gameLibrary,
      "@motion-sdk/core/physics": physicsLibrary,
    }) as GameDefinition;
    replay = (skill, seed, from, count) =>
      replayFrames(definition, { physics, entities: entitiesOf(doc), skill, seed }, Array.from({ length: count }, (_, i) => from + i / 24));
    frames = replay("expert", 11, 3, 48);
  });

  it("matches the posed replay at every keyframe", () => {
    const cameras = frames.map((f) => f.camera);
    const animated = trackedDocument({ ...doc, shots: [{ duration: 1 }] }, frames, cameras, 24);
    expect(animated.shots).toBeUndefined();
    expect(animated.timeline).toMatchObject({ fps: 24, frames: 48 });
    expect(animated.timeline.tracks.length).toBeGreaterThan(5);

    for (const index of [0, 17, 47]) {
      const got = evaluate(animated, index);
      const want = posedDocument(doc, frames[index]!);
      for (const id of frames[index]!.ids) {
        const a = got.objects.find((o) => o.id === id);
        const b = want.objects.find((o) => o.id === id);
        if (!a || !b) continue;
        const shown = (scale: number[]) => scale.some((v) => v !== 0);
        if (!b.visible) {
          expect(!a.visible || !shown(a.transform.scale), id).toBe(true);
          continue;
        }
        a.transform.position.forEach((v, k) => expect(v, `${id} position`).toBeCloseTo(b.transform.position[k]!, 3));
        a.transform.rotation.forEach((v, k) => expect(Math.cos(((v - b.transform.rotation[k]!) * Math.PI) / 180), `${id} rotation`).toBeCloseTo(1, 4));
      }
    }
  });

  it("only keys what moves and never spins the long way round", () => {
    const animated = trackedDocument(doc, frames, frames.map((f) => f.camera), 24);
    for (const track of animated.timeline.tracks) {
      expect(new Set(track.keys.map((k) => k.value)).size, track.id).toBeGreaterThan(1);
      if (!track.property.startsWith("rot.")) continue;
      for (let i = 1; i < track.keys.length; i++) expect(Math.abs(track.keys[i]!.value - track.keys[i - 1]!.value)).toBeLessThanOrEqual(180);
    }
  });

  it("frames every preset on a finite, moving or following camera", () => {
    for (const preset of PRESETS) {
      const move = cameraMove(preset, doc, frames);
      for (const i of [0, 24, 47]) {
        const camera = cameraAt(move, i);
        [...camera.position, ...camera.target, camera.fov].forEach((v) => expect(Number.isFinite(v), preset).toBe(true));
        expect(camera.position[1], preset).toBeGreaterThan(0);
      }
    }
    const low = cameraMove("low", doc, frames);
    const game = cameraMove("game", doc, frames);
    expect(low.from.position[1]).toBeLessThan(game.from.position[1] / 2);
    expect(game.follow).toHaveLength(48);
  });

  it("keeps the favoured player in the picture", () => {
    for (const from of [5, 17, 29, 39]) {
      const window = replay("beginner", 12, from, 48);
      const heroes = subjects(doc, window).map((s) => s.hero);
      for (const preset of PRESETS.filter((p) => p !== "game")) {
        cameraMove(preset, doc, window).follow.forEach((camera, i) => {
          const view: View = { ...camera, width: 1600, height: 900 };
          const [x, y] = project(view, heroes[i]!)!;
          expect(x, `${preset} at ${from} s, picture ${i}`).toBeGreaterThan(80);
          expect(x, `${preset} at ${from} s, picture ${i}`).toBeLessThan(1520);
          expect(y, `${preset} at ${from} s, picture ${i}`).toBeGreaterThan(45);
          expect(y, `${preset} at ${from} s, picture ${i}`).toBeLessThan(855);
        });
      }
    }
  });

  it("frames a coarser render as the preview", () => {
    // A window where one player barely moves, so half the frames alone would frame it differently.
    const window = replay("beginner", 12, 39, 12);
    for (const preset of PRESETS) {
      const preview = sampleShot(preset, doc, window, 12, 1);
      const draft = sampleShot(preset, doc, window, 6, 2);
      draft.cameras.forEach((camera, i) => expect(camera).toEqual(preview.cameras[i * 2]));
      draft.frames.forEach((frame, i) => expect(frame).toBe(preview.frames[i * 2]));
    }
  });

  it("restates the scene for a tracer that lights only with glow and sky", () => {
    const animated = trackedDocument(doc, frames, frames.map((f) => f.camera), 24);
    const { scene, exposure } = filmScene(animated, 12, 16 / 9, emptyLibrary());
    const stage = stageScene(scene as unknown as CompiledScene, doc, exposure);
    expect(stage.beauty.lighting).toEqual({});
    const softboxes = Object.keys(stage.beauty.nodes).filter((id) => id.startsWith("__softbox_"));
    expect(softboxes.length).toBeGreaterThan(0);
    expect(Object.keys(stage.guide.nodes).some((id) => id.startsWith("__softbox_"))).toBe(false);
    for (const material of Object.values(stage.beauty.materials)) expect(material.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(stage.beauty.materials.__softbox_0!.emissive_intensity).toBeGreaterThan(0);
  });
});

describe("pictures and estimates", () => {
  it("averages in linear light", () => {
    const image = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    expect([...halve(image, 2, 2)]).toEqual([188, 188, 188, 255]);
  });

  it("reads hex colours as linear light", () => {
    expect(linearRgb("#ffffff")).toEqual([1, 1, 1]);
    expect(linearRgb("#808080")[0]).toBeCloseTo(0.2158, 3);
  });

  it("estimates from the pictures already traced", () => {
    expect(secondsLeft([], 10, 3)).toBeNull();
    expect(secondsLeft([3000, 5000], 9, 3)).toBe(12);
    expect(duration(42)).toBe("42 s");
    expect(duration(600)).toBe("10 min");
  });
});

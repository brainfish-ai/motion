import { test } from "node:test";
import assert from "node:assert/strict";
import { act, character, dip, dissolve, film, freeze, prop, ramp, reverse, set, shotAt, speed, type FilmInput } from "../src/film.ts";

const room = set("room", { floor: { mesh: { geometry: { plane: { size: [10, 10] } } } } });
const yard = set("yard", { grass: { mesh: { geometry: { plane: { size: [30, 30] } } } } });
const hero = character("hero", (take: { clip: "idle" | "wave" }, shot) => ({
  body: { mesh: { geometry: { capsule: {} } }, params: { clip: take.clip, from: shot.start } },
  hand: { parent: "body", constrain: [{ look_at: { at: "body" } }, { look_at: { at: "sun" } }] },
  look: {},
  fox: { mesh: { geometry: { model: { src: "fox.glb", bones: { head: "look", spine: "sun" } } } } },
}));
const ball = prop("ball", () => ({ orb: { mesh: { geometry: { sphere: {} } } } }));
const cam: { position: [number, number, number]; target: [number, number, number] } = { position: [0, 2, 8], target: [0, 1, 0] };

const base = (): FilmInput => ({
  title: "Test film",
  logline: "A hero waves.",
  canvas: { width: 640, height: 360, fps: 30 },
  nodes: { sun: {} },
  sequences: [
    {
      name: "one",
      act: 1,
      scenes: [
        {
          name: "inside",
          set: room,
          cast: [act(hero, { clip: "idle" }, { at: [1, 0, 0], turn: 90 })],
          shots: [
            { name: "wide", duration: 2, camera: cam, beats: [{ name: "look", at: 1, caption: "Hello" }] },
            { name: "close", duration: 1.5, camera: cam, cast: [act(hero, { clip: "wave" }), act(ball, undefined, { scale: 0.5 })], beats: [{ name: "wave", at: 0.5, caption: "Bye" }],
              tracks: { roll: { target: "ball/orb", property: "position", keyframes: [{ t: 0, value: [0, 0, 0] }, { t: 1, value: [1, 0, 0] }] } } },
          ],
        },
      ],
    },
    { name: "two", scenes: [{ name: "outside", set: yard, shots: [{ name: "end", duration: 1, camera: cam }] }] },
  ],
  clips: {
    hello: { from: "inside/wide#look", after: 1.5, formats: { vertical: { preset: "x_9x16", framing: "cover" }, square: { preset: "x_1x1" } } },
    act2: { from: "two" },
  },
});

test("film compiles shots, sets and takes to a plain scene", () => {
  const { scene, timeline } = film(base());
  assert.deepEqual(scene.shots?.map((s) => [s.name, s.duration]), [["inside/wide", 2], ["inside/close", 1.5], ["outside/end", 1]]);
  assert.equal(scene.timeline?.duration, 4.5);
  assert.deepEqual(scene.meta, { title: "Test film", description: "A hero waves." });
  const nodes = scene.nodes ?? {};
  // Sets and takes are groups; set nodes hang under the set's root.
  assert.equal(nodes.floor.parent, "set_room");
  assert.deepEqual(nodes.hero__inside_wide.transform, { position: [1, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] });
  assert.equal(nodes.hero__inside_wide__body.parent, "hero__inside_wide");
  assert.equal(nodes.hero__inside_wide__hand.parent, "hero__inside_wide__body");
  assert.deepEqual(nodes.hero__inside_wide__hand.constrain, [{ look_at: { at: "hero__inside_wide__body" } }, { look_at: { at: "sun" } }]);
  assert.deepEqual(nodes.hero__inside_close__body.params, { clip: "wave", from: 2 });
  // model.bones targets inside the take are renamed with it; outside ones are left alone.
  const fox = nodes.hero__inside_wide__fox.mesh?.geometry as { model: { bones: Record<string, string> } };
  assert.deepEqual(fox.model.bones, { head: "hero__inside_wide__look", spine: "sun" });
  assert.ok(nodes.sun);
  // Visible only during their shots.
  const tracks = scene.timeline?.tracks ?? {};
  assert.deepEqual(tracks.vis_set_room.keyframes?.map((k) => [k.t, k.value]), [[0, [1, 1, 1]], [3.5, [0, 0, 0]]]);
  assert.deepEqual(tracks.vis_set_yard.keyframes?.map((k) => [k.t, k.value]), [[0, [0, 0, 0]], [3.5, [1, 1, 1]]]);
  assert.deepEqual(tracks.vis_ball__inside_close.keyframes?.map((k) => [k.t, k.value]), [[0, [0, 0, 0]], [2, [0.5, 0.5, 0.5]], [3.5, [0, 0, 0]]]);
  // Shot-local tracks move to master time and resolve actor targets.
  assert.equal(tracks.inside_close__roll.target, "ball__inside_close__orb");
  assert.deepEqual(tracks.inside_close__roll.keyframes?.map((k) => k.t), [2, 3]);
  assert.deepEqual(timeline.sequences, [{ name: "one", start: 0, end: 3.5, act: 1 }, { name: "two", start: 3.5, end: 4.5 }]);
  assert.equal(shotAt(timeline, 2.2)?.id, "inside/close");
});

test("clips become exports with ranges and captions", () => {
  const { scene, timeline } = film(base());
  const v = scene.exports?.hello_vertical;
  assert.equal(v?.start, 1);
  assert.equal(v?.duration, 1.5);
  assert.equal(v?.framing, "cover");
  assert.deepEqual(v?.captions, [{ start: 1, end: 2, text: "Hello" }, { start: 2.5, end: 2.5, text: "Bye" }].filter((c) => c.end > c.start));
  assert.equal(scene.exports?.hello_square?.preset, "x_1x1");
  assert.deepEqual(scene.exports?.act2, { seamless_loop: false, start: 3.5, duration: 1 });
  assert.deepEqual(timeline.clips.map((c) => [c.name, c.start, c.end, c.exports]), [["hello", 1, 2.5, ["hello_vertical", "hello_square"]], ["act2", 3.5, 4.5, ["act2"]]]);
  assert.deepEqual(timeline.beats.map((b) => [b.id, b.t]), [["inside/wide#look", 1], ["inside/close#wave", 2.5]]);
});

test("the edit decision list reorders, drops and adds transitions", () => {
  const { scene, timeline } = film({ ...base(), edit: ["outside/end", { shot: "inside/close", transition: { fade: {} } }], clips: {} });
  assert.deepEqual(scene.shots?.map((s) => s.name), ["outside/end", "inside/close"]);
  assert.deepEqual(scene.shots?.[1].transition, { fade: {} });
  assert.equal(timeline.duration, 2.5);
  assert.equal(scene.nodes?.hero__inside_wide, undefined);
});

test("broken films fail with a fix", () => {
  const offFrame = base();
  offFrame.sequences[0].scenes[0].shots[0].duration = 2.01;
  assert.throws(() => film(offFrame), /use 2 s so the cut lands on a frame/);
  assert.throws(() => film({ ...base(), clips: { x: { from: "inside/nope" } } }), /not a sequence, scene, shot or beat/);
  assert.throws(() => film({ ...base(), edit: ["inside/nope"] }), /not a shot; shots are inside\/wide/);
  assert.throws(() => film({ ...base(), clips: { x: { from: "inside/wide#look" } } }), /clip "x" is empty/);
  const dup = base();
  dup.sequences[1].scenes[0].name = "inside";
  assert.throws(() => film(dup), /scene names must be unique/);
  assert.throws(
    () => film({ ...base(), clips: {}, sequences: [{ name: "s", scenes: [{ name: "a", shots: [{ name: "x", duration: 1, camera: cam, tracks: { t: { target: "hero/nope", property: "opacity", keyframes: [] } }, cast: [act(hero, { clip: "idle" })] }] }] }] }),
    /has no node "nope"/,
  );
});

test("sounds are placed by reference", () => {
  const { scene } = film({ ...base(), audio: [{ src: "tone(440)", at: "inside/close#wave", delay: 0.25, duration: 0.5 }, { src: "clicks", at: 0 }] });
  assert.deepEqual(scene.audio, [{ src: "tone(440)", start: 2.75, duration: 0.5 }, { src: "clicks", start: 0 }]);
});

test("dissolves and remaps compile to shot-owned nodes, sequences carry post", () => {
  const input = base();
  input.sequences[1].post = { exposure: -1, grade: { saturation: 0.6 } };
  input.sequences[0].scenes[0].shots[1].remap = freeze(1, speed(0.5));
  const { scene } = film({ ...input, edit: ["inside/wide", { shot: "inside/close", transition: dissolve(0.5) }, { shot: "outside/end", transition: dip("#000000", 1, 0.2) }] });
  // No visibility keyframes: each shot lists the set and takes it shows.
  const tracks = scene.timeline?.tracks ?? {};
  assert.equal(Object.keys(tracks).filter((k) => k.startsWith("vis_")).length, 0);
  assert.deepEqual(scene.shots?.map((s) => s.nodes), [
    ["set_room", "hero__inside_wide"],
    ["set_room", "hero__inside_close", "ball__inside_close"],
    ["set_yard"],
  ]);
  assert.deepEqual(scene.nodes?.ball__inside_close.transform?.scale, [0.5, 0.5, 0.5]);
  assert.deepEqual(scene.shots?.[1].remap, { speed: 0.5, freeze: 1 });
  assert.deepEqual(scene.shots?.[1].transition, { dissolve: { duration: 0.5 } });
  assert.deepEqual(scene.shots?.[2].transition, { dip: { color: "#000000", duration: 1, hold: 0.2 } });
  assert.deepEqual(scene.sequences, { two: { post: { exposure: -1, grade: { saturation: 0.6 } } } });
  assert.deepEqual(scene.shots?.map((s) => s.sequence), [undefined, undefined, "two"]);
});

test("plain films keep visibility keyframes unless owned is asked for", () => {
  assert.equal(film(base()).scene.shots?.some((s) => s.nodes), false);
  assert.ok(film({ ...base(), owned: true }).scene.shots?.every((s) => s.nodes?.length));
  assert.deepEqual(reverse(ramp([[0, 0], [1, 2, "ease_in_out_sine"]])), { keys: [{ t: 0, source: 0 }, { t: 1, source: 2, easing: "ease_in_out_sine" }], reverse: true });
});

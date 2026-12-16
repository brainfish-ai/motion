/**
 * HAND-AUTHORED short film (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * "The Lantern Heart": a 25-second short that shows the film toolkit in
 * one place. Original character, sets and story.
 *
 * Logline: a little moss-and-stone figure carries a glowing heart through a
 * night of rain, snow and fog, keeping it lit until the sun comes up.
 *
 * What it shows:
 * - three sequences, each with its own look (`post` on the sequence), and
 *   shots that change it further (depth of field, grain, vignette);
 * - cross-dissolves, a dip to black and a dip to white;
 * - time remaps: slow motion, a freeze frame, a rewind and a speed ramp;
 * - weather: rain with splashes and a wet street, snow, and ground mist;
 * - the heart's glow material: a fresnel rim and a heartbeat pulse;
 * - shot-owned nodes: every shot lists the set and takes it draws, so only
 *   those are drawn and loaded while it plays.
 *
 *   node examples/ts/film-lantern-heart.ts > film-lantern-heart.json
 */
import type { Geometry, Node, Track, Vec3 } from "@motion-sdk/scene";
import { act, character, dip, dissolve, film, freeze, prop, ramp, reverse, set, speed, type FilmShot, type Staging } from "@motion-sdk/scene/film";

// ---------------------------------------------------------------------------
// The heart, and Moss who carries it

/** The glowing heart: a rounded diamond with two lobes on its upper edges, about 0.34 m wide. */
function heartNodes(parent?: string): Record<string, Node> {
  const p = parent ? { parent } : {};
  const part = (position: Vec3, geometry: Geometry, rotation: Vec3 = [0, 0, 0]): Node => ({
    parent: "heart",
    transform: { position, rotation },
    mesh: { geometry, material: "heart", cast_shadows: false },
  });
  return {
    heart: { ...p, transform: { scale: [1, 1, 0.78] } },
    heart_l: part([-0.0707, 0.0707, 0], { sphere: { radius: 0.1, segments: 32 } }),
    heart_r: part([0.0707, 0.0707, 0], { sphere: { radius: 0.1, segments: 32 } }),
    heart_tip: part([0, 0, 0], { rounded_box: { size: [0.2, 0.2, 0.17], radius: 0.06 } }, [0, 0, 45]),
  };
}

interface MossTake {
  /** Carries the heart in both hands. */
  heart?: boolean;
  /** Head pitch in degrees: positive looks up. */
  look?: number;
}

/** Moss: a small stone figure with a mossy cap, about 1.2 m tall. `bob` carries the walk bounce. */
const moss = character("moss", (take: MossTake) => {
  const nodes: Record<string, Node> = {
    bob: {},
    body: { parent: "bob", transform: { position: [0, 0.44, 0], scale: [1, 1, 0.85] }, mesh: { geometry: { capsule: { radius: 0.24, length: 0.4 } }, material: "stone" } },
    head: { parent: "bob", transform: { position: [0, 0.98, 0], rotation: [-(take.look ?? 0), 0, 0] } },
    skull: { parent: "head", mesh: { geometry: { sphere: { radius: 0.23, segments: 32 } }, material: "stone" } },
    cap: { parent: "head", transform: { position: [0, 0.09, -0.01], scale: [1.08, 0.62, 1.08] }, mesh: { geometry: { sphere: { radius: 0.23, segments: 32 } }, material: "moss" } },
    sprout: { parent: "head", transform: { position: [0.05, 0.25, 0], rotation: [0, 0, -18], scale: [1, 1, 0.35] }, mesh: { geometry: { cone: { radius: 0.05, height: 0.16, segments: 12 } }, material: "moss" } },
  };
  for (const s of [1, -1]) {
    const side = s > 0 ? "l" : "r";
    nodes[`eye_${side}`] = { parent: "head", transform: { position: [0.075 * s, 0.01, 0.2], scale: [0.85, 1.2, 0.6] }, mesh: { geometry: { sphere: { radius: 0.035, segments: 16 } }, material: "eye", cast_shadows: false } };
    // Arms reach forward to cradle the heart, or hang at the sides.
    const arm = take.heart ? { position: [0.17 * s, 0.66, 0.14] as Vec3, rotation: [-72, 0, 24 * s] as Vec3 } : { position: [0.27 * s, 0.58, 0] as Vec3, rotation: [0, 0, 12 * s] as Vec3 };
    nodes[`arm_${side}`] = { parent: "bob", transform: arm, mesh: { geometry: { capsule: { radius: 0.065, length: 0.2 } }, material: "stone" } };
  }
  if (take.heart) Object.assign(nodes, heartNodes("bob"), { heart: { parent: "bob", transform: { position: [0, 0.68, 0.33], scale: [1, 1, 0.78] } } });
  return nodes;
});

/** The heart on its own, for the close-ups where it fills the frame. */
const heart = prop("heart", () => heartNodes());

// ---------------------------------------------------------------------------
// Sets

/** A street at night: wet asphalt, lit windows, two lamps, rain. */
const street = set("street", {
  street_ground: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [40, 40] } }, material: "asphalt" } },
  street_kerb: { transform: { position: [0, 0.06, -2.6] }, mesh: { geometry: { box: { size: [40, 0.12, 0.3] } }, material: "kerb" } },
  street_pavement: { transform: { position: [0, 0.07, -4.6] }, mesh: { geometry: { box: { size: [40, 0.14, 3.8] } }, material: "pavement" } },
  ...Object.fromEntries(
    [[-7.5, 7, 4.8], [-1.8, 9.5, 5.6], [4.2, 6.2, 5], [9.6, 8.4, 5.4]].map(([x, h, w], i) => [
      `street_house${i}`,
      { transform: { position: [x, h / 2, -9] }, mesh: { geometry: { box: { size: [w, h, 4] } }, material: "brick" } } satisfies Node,
    ]),
  ),
  ...Object.fromEntries(
    [[-7.5, 7, 4.8], [-1.8, 9.5, 5.6], [4.2, 6.2, 5], [9.6, 8.4, 5.4]].map(([x, h, w], i) => [
      `street_windows${i}`,
      {
        transform: { position: [x, h / 2 + 0.6, -6.98] },
        mesh: { geometry: { box: { size: [0.7, 1, 0.04] } }, material: i % 2 ? "window_warm" : "window_dim", cast_shadows: false, instances: { grid: { count: [Math.floor(w / 1.4), Math.floor((h - 2) / 1.9), 1], spacing: [1.4, 1.9, 1] } } },
      } satisfies Node,
    ]),
  ),
  ...Object.fromEntries(
    [-4.2, 5.4].flatMap((x, i) => [
      [`street_post${i}`, { transform: { position: [x, 1.8, -3.2] }, mesh: { geometry: { cylinder: { radius: 0.05, height: 3.6, segments: 12 } }, material: "iron" } } satisfies Node],
      [`street_lamp${i}`, { transform: { position: [x, 3.65, -3.2] }, mesh: { geometry: { sphere: { radius: 0.2, segments: 24 } }, material: "lamp", cast_shadows: false } } satisfies Node],
    ]),
  ),
  street_rain: { transform: { position: [0, 0, 0] }, weather: { rain: { intensity: 1.1, wind: [1.6, 0, 0.3], area: [16, 12], height: 7, wet: 0.85 } } },
});

/** A footbridge over a dark stream, pines on the far bank, snow. */
const bridge = set("bridge", {
  bridge_bank: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [50, 50] } }, material: "snow" } },
  bridge_stream: { transform: { position: [0, 0.03, 0], rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [50, 3.2] } }, material: "stream" } },
  bridge_deck: { transform: { position: [0, 0.35, 0], rotation: [0, 90, 0] }, mesh: { geometry: { box: { size: [5, 0.14, 1.5] } }, material: "wood" } },
  bridge_rail_l: { transform: { position: [-0.72, 0.85, 0], rotation: [0, 90, 0] }, mesh: { geometry: { box: { size: [5, 0.08, 0.08] } }, material: "wood" } },
  bridge_rail_r: { transform: { position: [0.72, 0.85, 0], rotation: [0, 90, 0] }, mesh: { geometry: { box: { size: [5, 0.08, 0.08] } }, material: "wood" } },
  bridge_posts: {
    transform: { position: [0, 0.6, -2.4] },
    mesh: { geometry: { box: { size: [0.1, 0.55, 0.1] } }, material: "wood", instances: { grid: { count: [2, 1, 5], spacing: [1.44, 1, 1.2] } } },
  },
  bridge_pines: {
    transform: { position: [-9, 2.2, -8] },
    mesh: { geometry: { cone: { radius: 1.2, height: 4.4, segments: 10 } }, material: "pine", instances: { array: { count: 8, step: [2.6, 0, -0.7] } } },
  },
  bridge_pines_near: {
    transform: { position: [-7.4, 1.6, 6.5] },
    mesh: { geometry: { cone: { radius: 0.9, height: 3.2, segments: 10 } }, material: "pine", instances: { array: { count: 3, step: [-1.8, 0, 1.1] } } },
  },
  bridge_snow: { transform: { position: [0, 0, 0] }, weather: { snow: { intensity: 0.9, wind: [-0.8, 0, 0.2], area: [16, 14], height: 7 } } },
});

/** A low field at dawn: a far sky glow, the sun's disc, standing stones, ground mist. */
const field = set("field", {
  field_ground: { mesh: { geometry: { terrain: { size: [80, 80], height: 0.25, scale: 0.06, seed: 3 } }, material: "grass" } },
  field_sky: { transform: { position: [0, 9, -40] }, mesh: { geometry: { plane: { size: [140, 26] } }, material: "dawn_sky", cast_shadows: false } },
  field_sun: { transform: { position: [6, 3.4, -38] }, mesh: { geometry: { sphere: { radius: 2.2, segments: 32 } }, material: "sun", cast_shadows: false } },
  field_stones: {
    transform: { position: [-4.5, 0.45, -5] },
    mesh: { geometry: { rounded_box: { size: [0.7, 1.1, 0.45], radius: 0.12 } }, material: "stone", instances: { list: [{ position: [0, 0, 0] }, { position: [2.2, 0.15, -1.6], rotation: [0, 30, 4], scale: [0.8, 1.3, 0.9] }, { position: [7.6, -0.05, -0.8], rotation: [0, -20, -6] }] } },
  },
  field_mist: { transform: { position: [0, 0, -2] }, weather: { fog: { intensity: 0.8, wind: [0.4, 0, 0], area: [30, 20], height: 1.2, color: "#f6dcc8" } } },
});

// ---------------------------------------------------------------------------
// Shots. Moss stands at the origin facing +z (the camera side) unless staged otherwise.

/** Where the depth of field focuses in each shot (a world empty that jumps on every cut). */
const FOCUS: Record<string, Vec3> = {};
const shot = (scene: string, s: FilmShot & { focus: Vec3 }): FilmShot => {
  const { focus, ...rest } = s;
  FOCUS[`${scene}/${s.name}`] = focus;
  return rest;
};
const at = (x: number, y: number, z: number, turn = 0, extra: Staging = {}): Staging => ({ at: [x, y, z], turn, ...extra });

/** A walking bounce on Moss's `bob` for `duration` seconds, two steps a second. */
const bounce = (duration: number): Track => ({
  target: "moss/bob",
  property: "position",
  keyframes: Array.from({ length: Math.round(duration * 4) + 1 }, (_, k) => ({ t: k / 4, value: [0, k % 2 ? 0.045 : 0, 0] as Vec3, easing: "ease_in_out_sine" as const })),
});
/** The heart turning slowly where it hangs. */
const turnHeart = (target: string, duration: number, degrees = 40): Track => ({
  target,
  property: "rotation",
  keyframes: [
    { t: 0, value: [0, -degrees / 2, 0], easing: "ease_in_out_sine" },
    { t: duration, value: [0, degrees / 2, 0] },
  ],
});

const short = film({
  title: "The Lantern Heart",
  logline: "A little moss-and-stone figure carries a glowing heart through a night of rain, snow and fog, keeping it lit until the sun comes up.",
  seed: 11,
  canvas: { width: 1280, height: 720, fps: 30 },
  environment: {
    background: { linear_gradient: { from: "#05070d", to: "#1a2236" } },
    reflections: "sky",
    fog: { density: 0.025, color: "#1b2233" },
  },
  lighting: {
    rig: null,
    shadows: { softness: 2.5, strength: 0.55 },
    lights: {
      moon: { directional: { direction: [-0.4, -0.75, -0.5], intensity: 1.6, color: "#a8bcff", cast_shadows: true } },
      rim: { directional: { direction: [0.3, -0.65, 0.7], intensity: 0.45, color: "#ffc9a0" } },
      fill: { ambient: { intensity: 0.45, color: "#5a6a8f" } },
    },
  },
  // TODO: once the reworked sets (pull request #201) are in, swap their
  // hand-written surface textures for `finish` presets (brick, stucco, stone,
  // planks, bark, asphalt with puddles, grass), their decal shadows for
  // `contact_shadow`, the sky plane for `dome`, and the lamp and heart lights
  // for `practical`; then rerun `motion-sdk film lint --render` and update the
  // baseline in crates/motion-sdk-cli/tests/films/.
  materials: {
    heart: { color: "#ff6f86", emissive: "#ff2d55", emissive_intensity: 6, roughness: 0.35, glow: { rim: 3, power: 2.6, pulse: { bpm: 66, depth: 0.55 } } },
    stone: { color: "#7f8478", roughness: 0.85 },
    moss: { color: "#5d8c45", roughness: 0.95, sheen: 0.4 },
    eye: { color: "#141414", roughness: 0.15, clearcoat: 1 },
    asphalt: { color: "#26282e", roughness: 0.7 },
    kerb: { color: "#6b6e74", roughness: 0.8 },
    pavement: { color: "#4b4e55", roughness: 0.8 },
    brick: { color: "#4a3a3c", roughness: 0.9 },
    window_warm: { color: "#ffd29a", emissive: "#ffb867", emissive_intensity: 2.4, unlit: true },
    window_dim: { color: "#7a6a5a", emissive: "#a8874f", emissive_intensity: 0.9, unlit: true },
    iron: { color: "#1d1f24", roughness: 0.4, metalness: 0.8 },
    lamp: { color: "#fff1d0", emissive: "#ffd89a", emissive_intensity: 6, unlit: true },
    snow: { color: "#c9d2e0", roughness: 0.9 },
    stream: { color: "#0c1420", roughness: 0.08, metalness: 0.2 },
    wood: { color: "#5a4030", roughness: 0.85 },
    pine: { color: "#2c4a3a", roughness: 0.9 },
    grass: { color: "#6b7a45", roughness: 0.95 },
    dawn_sky: { color: "#ffffff", map: { texture: "dawn_gradient" }, unlit: true },
    sun: { color: "#fff0d8", emissive: "#ffc27a", emissive_intensity: 5, unlit: true },
  },
  // In every shot: the focus empty the depth of field follows.
  nodes: {
    focus: { transform: { position: [0, 1, 0] } },
  },
  post: {
    tone_mapping: "agx",
    bloom: 0.5,
    bloom_threshold: 1.0,
    bloom_radius: 0.65,
    dof: { focus: "focus", aperture: 1.6, max_blur: 0.01 },
    vignette: 0.25,
    grain: 0.03,
    msaa: 4,
  },
  sequences: [
    {
      name: "rain",
      act: 1,
      post: { exposure: -0.1, grade: { contrast: 1.1, saturation: 0.85, temperature: -0.12, shadows: "#22304f", highlights: "#ffd7b0", split: 0.3 }, bloom: 0.65, vignette: 0.35 },
      scenes: [
        {
          name: "street",
          set: street,
          shots: [
            shot("street", {
              name: "walk", duration: 5, focus: [0, 0.8, 0],
              note: "Wide, slow push: Moss walks the wet street with the heart, the only warm thing in the rain.",
              camera: { position: [-3.2, 2.1, 8.5], target: [0, 1, -1], focal_length: 30 },
              to: { position: [-1.6, 1.5, 5.6], target: [0, 0.9, -0.5], focal_length: 34 },
              easing: "ease_in_out_sine",
              cast: [act(moss, { heart: true, look: -6 }, at(-3, 0, 0.4, 70, { moves: [{ t: 0, at: [-3, 0, 0.4] }, { t: 5, at: [0.4, 0, 0.2] }] }))],
              tracks: { bob: bounce(5) },
              beats: [{ name: "rain", at: 0.5, caption: "It rained all night." }],
            }),
            shot("street", {
              name: "heart", duration: 3, focus: [0.4, 0.68, 0.53],
              note: "Close on the heart in Moss's hands. Half-speed: the drops hang and slide past.",
              transition: dissolve(1),
              remap: speed(0.5),
              post: { dof: { focus: "focus", aperture: 4, max_blur: 0.03 } },
              camera: { position: [1.3, 1.05, 2.2], target: [0.4, 0.85, 0.45], focal_length: 48 },
              to: { position: [1.15, 1.0, 2.0], target: [0.4, 0.82, 0.45], focal_length: 52 },
              cast: [act(moss, { heart: true, look: 10 }, at(0.4, 0, 0.2, 0))],
              beats: [{ name: "keep", at: 1, caption: "Moss kept the little heart warm." }],
            }),
            shot("street", {
              name: "hold", duration: 2.5, focus: [0, 1, 0],
              note: "Low and wide by the kerb. The rain stops in mid-air: the world holds its breath.",
              remap: freeze(1),
              post: { grain: 0.1, vignette: 0.55, exposure: -0.3 },
              camera: { position: [2.6, 0.25, 3.6], target: [0, 1, 0], focal_length: 24 },
              cast: [act(moss, { heart: true, look: 25 }, at(0.4, 0, 0.2, -20))],
            }),
          ],
        },
      ],
    },
    {
      name: "snow",
      act: 2,
      post: { exposure: -0.2, grade: { contrast: 1.05, saturation: 0.6, temperature: -0.25, shadows: "#2b3a5a" }, bloom: 0.55 },
      scenes: [
        {
          name: "bridge",
          set: bridge,
          shots: [
            shot("bridge", {
              name: "cross", duration: 4, focus: [0, 1, 0],
              note: "The rain turns to snow. Wide: Moss crosses the footbridge.",
              transition: dip("#000000", 1.2, 0.2),
              camera: { position: [5.5, 2.2, 4.2], target: [0, 0.9, 0], focal_length: 32 },
              to: { position: [4.6, 1.9, 3.3], target: [0, 0.9, -0.4], focal_length: 34 },
              easing: "ease_in_out_sine",
              cast: [act(moss, { heart: true }, at(0, 0.42, 2.2, 180, { moves: [{ t: 0, at: [0, 0.42, 2.2] }, { t: 4, at: [0, 0.42, -1.2] }] }))],
              tracks: { bob: bounce(4) },
              beats: [{ name: "snow", at: 0.6, caption: "Then it snowed." }],
            }),
            shot("bridge", {
              name: "gust", duration: 2, focus: [0, 1, -1.2],
              note: "A gust: the moment rewinds, flakes flying back up, Moss stepping back.",
              remap: reverse(),
              camera: { position: [-2.8, 1.3, 1.2], target: [0, 1, -1.2], focal_length: 40 },
              cast: [act(moss, { heart: true }, at(0, 0.42, -0.4, 180, { moves: [{ t: 0, at: [0, 0.42, -0.4] }, { t: 2, at: [0, 0.42, -1.6] }] }))],
              tracks: { bob: bounce(2) },
            }),
            shot("bridge", {
              name: "close", duration: 2.5, focus: [0, 1.0, -1.2],
              note: "Close: Moss looks down at the heart, still beating.",
              transition: dissolve(0.8),
              post: { dof: { focus: "focus", aperture: 3, max_blur: 0.025 } },
              camera: { position: [0.7, 1.3, -3.7], target: [0, 1.12, -1.6], focal_length: 45 },
              cast: [act(moss, { heart: true, look: -14 }, at(0, 0.42, -1.6, 180))],
            }),
          ],
        },
      ],
    },
    {
      name: "dawn",
      act: 3,
      post: { exposure: 0.35, grade: { contrast: 1.04, saturation: 1.15, temperature: 0.3, highlights: "#ffd6a0", shadows: "#5a4a6a", split: 0.25 }, bloom: 0.9, mist: 0.25, vignette: 0.2 },
      scenes: [
        {
          name: "field",
          set: field,
          shots: [
            shot("field", {
              name: "sunrise", duration: 4, focus: [0, 1, 0],
              note: "Dip to white: dawn. Wide over the misty field, a speed ramp racing the mist then easing into the moment.",
              transition: dip("#fff4e6", 1.4),
              remap: ramp([[0, 0], [1.5, 4, "ease_out_sine"], [4, 5.2]]),
              camera: { position: [-2.4, 1.3, 7.5], target: [0.6, 1.4, -6], focal_length: 28 },
              to: { position: [-1.8, 1.2, 6.2], target: [0.8, 1.4, -6], focal_length: 30 },
              cast: [act(moss, { heart: true, look: 8 }, at(0, 0.3, 0, 160))],
              beats: [{ name: "dawn", at: 1.2, caption: "And then the sun came up." }],
            }),
            shot("field", {
              name: "lift", duration: 3, focus: [0, 1.6, 0.2],
              note: "Close on the heart, raised to the sun, glowing on its own.",
              transition: dissolve(1),
              post: { dof: { focus: "focus", aperture: 3.2, max_blur: 0.03 } },
              camera: { position: [-0.6, 1.25, 2.2], target: [0.2, 1.6, -0.4], focal_length: 50 },
              to: { position: [-0.5, 1.2, 2], target: [0.2, 1.7, -0.4], focal_length: 52 },
              cast: [
                act(moss, { look: 24 }, at(0, 0.3, 0, 160)),
                act(heart, undefined, at(0, 1.4, 0.2, 0, { moves: [{ t: 0, at: [0.05, 1.35, -0.3] }, { t: 3, at: [0.1, 1.85, -0.25], easing: "ease_out_sine" }] })),
              ],
              tracks: { turn: turnHeart("heart/heart", 3) },
            }),
          ],
        },
      ],
    },
  ],
  clips: {
    rain: { title: "Rain", from: "street/walk", to: "street/hold", formats: { vertical: { preset: "x_9x16", framing: "cover" } } },
  },
  exports: { master: { preset: "x_16x9", seamless_loop: false } },
});

short.scene.textures = { dawn_gradient: { src: "linear-gradient(0deg, #ffb27a, #f2a1a0 35%, #7f86b8 75%, #3d4772)" } };

// Depth of field follows each shot's subject: the focus empty jumps on every cut.
short.scene.timeline!.tracks!.focus = {
  target: "focus",
  property: "position",
  keyframes: short.timeline.shots.map((s) => ({ t: s.start, value: FOCUS[s.id], easing: { steps: 1 } })),
};

export const timeline = short.timeline;
export const scene = short.scene;
export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

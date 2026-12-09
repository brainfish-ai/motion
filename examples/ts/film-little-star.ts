/**
 * HAND-AUTHORED short film (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * "Pip and the Little Star": a one-minute, warm feature-animation-style short
 * built with `film()` from @motion-sdk/scene/film. Original characters,
 * buildings and story; no outside music, characters or logos.
 *
 * Logline: when a tiny star tumbles out of the evening sky into his school
 * garden, a little fox named Pip has to find a way to send it home, even
 * though it means saying goodbye.
 *
 * Look: a soft, plush storybook world in golden afternoon light. Pip is the
 * hand-authored fox from examples/ts/fox-character.ts; the school, garden
 * and meadow are hand-authored sets from examples/ts/storybook-sets.ts.
 *
 * Structure: setup (Pip alone on the hill), inciting moment (a star falls),
 * rising action (they meet; two failed tries to send it back up), climax (a
 * little joy makes the star blaze and rise) and a heartfelt button (it leaves
 * Pip a spark of light). 13 shots, 60 s at 30 fps, three sequences.
 *
 * Every shot is staged on its own, the way an animated feature cheats each
 * setup: Pip and the star are built once (characters), and each shot casts
 * them with a take (a clip and an expression) and a spot. Clip and
 * expression changes land on cuts. The meadow hill and the school garden are
 * sets that only draw in the shots that use them.
 *
 *   node examples/ts/film-little-star.ts > film-little-star.json
 */
import type { Material, Node, Track, Vec3 } from "@motion-sdk/scene";
import { act, character, film, prop, set, type FilmShot, type Staging } from "@motion-sdk/scene/film";
import { BODY_PARTS, EYE_PARTS, FOX, HEAD_CENTER, HEAD_PARTS, NECK, foxMaterials, foxTextures } from "./fox-character.ts";
import { gardenSet, hillSet, storybookMaterials } from "./storybook-sets.ts";

// ---------------------------------------------------------------------------
// Characters

type PipClip = "idle" | "wave" | "cheer" | "shrug" | "walk";
type Face = "content" | "worry" | "oh" | "smile" | "joy" | "puzzled";

/** Shape key weights per expression: mouth, brows and eyes (the eyes keep their blink clip). */
const FACES: Record<Face, { mouth: Record<string, number>; brows: Record<string, number>; eyes: Record<string, number> }> = {
  content: { mouth: { smile: 0.45 }, brows: {}, eyes: {} },
  worry: { mouth: { smile: 0, oh: 0.12 }, brows: { worry: 0.9 }, eyes: { wide: 0.1 } },
  oh: { mouth: { oh: 0.9, open: 0.2 }, brows: { raise: 1 }, eyes: { wide: 0.3 } },
  smile: { mouth: { smile: 1, open: 0.2 }, brows: { raise: 0.5 }, eyes: { happy: 0.6 } },
  joy: { mouth: { smile: 0.75, open: 0.85 }, brows: { raise: 1 }, eyes: { happy: 0.95 } },
  puzzled: { mouth: { oh: 0.55 }, brows: { raise: 0.35, worry: 0.9 }, eyes: { wide: 0.35 } },
};

interface PipTake {
  clip: PipClip;
  face: Face;
  /** Head pitch in degrees: positive looks up. */
  look?: number;
  /** Head turn in degrees: positive looks to Pip's left (screen right when facing the camera). */
  glance?: number;
}

/** How much bigger than the model's own size Pip is drawn (a fox cub about 1.75 m to the ear tips at this scale, matching the sets). */
const PIP_SCALE = 1.3;

/** Pip the fox: a skinned body playing one clip per take, a head and eyes with shape keys. */
const pip = character("pip", (take: PipTake, shot) => {
  const nodes: Record<string, Node> = { rig: { transform: { scale: [PIP_SCALE, PIP_SCALE, PIP_SCALE] } } };
  // Clips start at the top of the shot, so a wave begins with the cut.
  const animation = { clip: take.clip, offset: -shot.start };
  for (const [part, material] of Object.entries(BODY_PARTS))
    nodes[`body_${part}`] = { parent: "rig", mesh: { geometry: { model: { src: `${FOX}/body.glb`, mesh: part, animation } }, material } };
  // A wave comes with a little head tilt toward the raised paw.
  nodes.head = { parent: "rig", transform: { position: NECK, rotation: [-(take.look ?? 0), take.glance ?? 0, take.clip === "wave" ? -7 : 0] } };
  const face = FACES[take.face];
  for (const [part, material] of Object.entries(HEAD_PARTS)) {
    const morph = part === "mouth" || part === "tongue" ? face.mouth : part === "dark" ? face.brows : undefined;
    nodes[`head_${part}`] = { parent: "head", mesh: { geometry: { model: { src: `${FOX}/head.glb`, mesh: part, ...(morph ? { morph } : {}) } }, material } };
  }
  for (const [part, material] of Object.entries(EYE_PARTS))
    nodes[`eyes_${part}`] = { parent: "head", transform: { position: HEAD_CENTER }, mesh: { geometry: { model: { src: `${FOX}/eyes.glb`, mesh: part, animation: { clip: "blink", offset: shot.start % 6 }, morph: face.eyes } }, material, cast_shadows: false } };
  return nodes;
});

interface StarTake {
  /** Emissive strength: 2 is a tired glow, 12 and up blazes through the bloom. */
  glow: number;
  /** A trail of sparkles behind it (the fall). */
  trail?: boolean;
  /** A burst of sparkles (switch it on with a `burst` scale track). */
  burst?: boolean;
  /** Face shown (its eyes): false for far-away shots. */
  face?: boolean;
}

/** The little star: a glowing five-pointed body with two eyes. Everything hangs under `body` so shot tracks can bounce it. */
const star = character("star", (take: StarTake) => {
  const nodes: Record<string, Node> = {
    body: {},
    core: { parent: "body", mesh: { geometry: { sphere: { radius: 0.1, segments: 32 } }, material: "star", cast_shadows: false }, transform: { scale: [1, 1, 0.8] } },
    halo: { parent: "body", particles: { preset: "sparkles", emitter: { sphere: { radius: 0.16 } }, count: 40, size: 0.025, lifetime: 1.2, speed: 0.05, colors: ["#fff3c4", "#ffd36b"], glow: 3 } },
  };
  for (let i = 0; i < 5; i++) {
    const a = (i * 72 * Math.PI) / 180;
    nodes[`point${i}`] = {
      parent: "body",
      transform: { position: [Math.sin(a) * 0.13, Math.cos(a) * 0.13, 0], rotation: [0, 0, (-i * 72)], scale: [1, 1, 0.7] },
      mesh: { geometry: { cone: { radius: 0.055, height: 0.12, segments: 16 } }, material: "star", cast_shadows: false },
    };
  }
  if (take.face !== false) {
    nodes.eyes = { parent: "body", transform: { position: [0, 0.015, 0.075] } };
    for (const s of [1, -1]) nodes[`eye${s > 0 ? "L" : "R"}`] = { parent: "eyes", transform: { position: [0.032 * s, 0, 0], scale: [0.8, 1.15, 0.6] }, mesh: { geometry: { sphere: { radius: 0.017, segments: 16 } }, material: "star_eye", cast_shadows: false } };
  }
  if (take.trail) nodes.trail = { parent: "body", particles: { preset: "sparkles", trail: true, count: 260, size: 0.09, lifetime: 1.6, speed: 0.15, colors: ["#fff6d8", "#ffc46b", "#ff8a5c"], glow: 4 } };
  if (take.burst) nodes.burst = { parent: "body", transform: { scale: [0.001, 0.001, 0.001] }, particles: { preset: "sparkles", emitter: { sphere: { radius: 0.1 } }, count: 160, size: 0.04, lifetime: 0.9, speed: 1.6, drag: 1.5, colors: ["#ffffff", "#ffe08a", "#ffb35c"], glow: 5 } };
  // Each take sets the glow on its own material copy, so shots can differ.
  for (const id of ["core", "point0", "point1", "point2", "point3", "point4"]) nodes[id].mesh!.material = `star_${Math.round(take.glow * 10)}`;
  return nodes;
});

/** The spark the star leaves behind: a small glowing mote. */
const mote = prop("mote", () => ({
  glow: { mesh: { geometry: { sphere: { radius: 0.035, segments: 16 } }, material: "star_80", cast_shadows: false } },
  sparkle: { particles: { preset: "sparkles", emitter: { sphere: { radius: 0.06 } }, count: 24, size: 0.02, lifetime: 1, speed: 0.04, colors: ["#fff3c4"], glow: 3 } },
}));

// ---------------------------------------------------------------------------
// Sets

/** The meadow hill where Pip waits for the first star. */
const hill = set("hill", hillSet("hill_"));

/** The school garden, with the old tree, where the star lands. */
const tree = set("tree", gardenSet("tree_"));

// ---------------------------------------------------------------------------
// Shots. Pip stands at the origin facing +z (the camera side) unless staged otherwise.

const PIP_HEAD: Vec3 = [0, 1.15, 0];
const hold = { steps: 1 } as const;
const pos = (target: string, keys: [number, Vec3, string?][]): Track => ({
  target,
  property: "position",
  keyframes: keys.map(([t, value, easing]) => ({ t, value, ...(easing ? { easing: easing as "linear" } : {}) })),
});
const scale = (target: string, keys: [number, Vec3][], easing: "linear" | typeof hold = "linear"): Track => ({ target, property: "scale", keyframes: keys.map(([t, value]) => ({ t, value, easing })) });
const glow = (target: string, keys: [number, number][]): Track => ({ target, property: "emissive_intensity", keyframes: keys.map(([t, value]) => ({ t, value, easing: "ease_in_out_sine" })) });
const blink = (at: number): Track => scale("star/eyes", [[0, [1, 1, 1]], [at, [1, 1, 1]], [at + 0.07, [1, 0.1, 1]], [at + 0.16, [1, 1, 1]]]);
/** The star's glowing parts, for emissive tracks. */
const starParts = ["core", "point0", "point1", "point2", "point3", "point4"];
const starGlow = (keys: [number, number][]): Record<string, Track> => Object.fromEntries(starParts.map((p) => [`glow_${p}`, glow(`star/${p}`, keys)]));

/** Where the depth of field focuses in each shot (a world empty that jumps on every cut). */
const FOCUS: Record<string, Vec3> = {};
const shot = (scene: string, s: FilmShot & { focus: Vec3 }): FilmShot => {
  const { focus, ...rest } = s;
  FOCUS[`${scene}/${s.name}`] = focus;
  return rest;
};
const at = (x: number, y: number, z: number, turn = 0, extra: Staging = {}): Staging => ({ at: [x, y, z], turn, ...extra });

const short = film({
  title: "Pip and the Little Star",
  logline: "When a tiny star tumbles out of the evening sky into his school garden, a little fox named Pip has to find a way to send it home, even though it means saying goodbye.",
  seed: 7,
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: { image: "/showcase/pip-nb3/backdrops/garden_sky_hills_16x9.jpg" },
    reflections: "sky",
    fog: { density: 0.0055, color: "#e8f0f8" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.38,
    shadows: { softness: 3.5, strength: 0.75, cascades: 3, distance: 50 },
    lights: {
      // Golden-hour sun from upper left with strong shadows for depth
      sun: { directional: { direction: [0.58, -0.75, -0.4], intensity: 3.2, color: "#fff6d6", cast_shadows: true } },
      // Warmer rim from behind for silhouette glow
      rim: { directional: { direction: [-0.32, -0.4, 0.88], intensity: 1.4, color: "#ffe0b4" } },
      // Sky-blue fill with more intensity for depth
      fill: { ambient: { intensity: 0.68, color: "#b8d6ff" } },
      // Soft bounce from ground for lift
      bounce: { directional: { direction: [0.2, 0.9, 0.3], intensity: 0.5, color: "#c8e8a8" } },
    },
  },
  materials: {
    ...foxMaterials,
    ...storybookMaterials,
    star_eye: { color: "#2d1c12", roughness: 0.16, clearcoat: 1, clearcoat_roughness: 0.04 },
    ...Object.fromEntries([25, 30, 40, 80, 160].map((g) => [`star_${g}`, { color: "#ffeeb0", emissive: "#ffd458", emissive_intensity: (g / 10) * 1.2, roughness: 0.35, metalness: 0.05 } satisfies Material])),
    hills: { color: "#a2d58e", roughness: 0.98, sheen: 0.15, sheen_color: "#c8f0b8" },
  },
  // In every shot: layered far hills with atmospheric perspective, enhanced pollen particles and the focus empty.
  nodes: {
    far_hills0: { transform: { position: [-40, -14, -90], scale: [1.6, 0.6, 1] }, mesh: { geometry: { sphere: { radius: 30, segments: 48 } }, material: "hills", cast_shadows: false }, opacity: 0.85 },
    far_hills1: { transform: { position: [35, -18, -100], scale: [1.8, 0.65, 1] }, mesh: { geometry: { sphere: { radius: 32, segments: 48 } }, material: "hills", cast_shadows: false }, opacity: 0.78 },
    far_hills2: { transform: { position: [10, -20, -120], scale: [2.0, 0.7, 1.2] }, mesh: { geometry: { sphere: { radius: 35, segments: 48 } }, material: "hills", cast_shadows: false }, opacity: 0.62 },
    pollen: { transform: { position: [0, 1.0, 0] }, particles: { preset: "embers", emitter: { box: { size: [12, 2.0, 9] } }, count: 72, size: 0.025, lifetime: 6, speed: 0.09, gravity: [0, 0.015, 0], colors: ["#fff8dc", "#fff4b8", "#ffe098"], glow: 1.8 } },
    fireflies: { transform: { position: [0, 0.8, 0] }, particles: { preset: "sparkles", emitter: { box: { size: [10, 1.5, 8] } }, count: 28, size: 0.018, lifetime: 4, speed: 0.05, colors: ["#f8e8b8", "#f0d890"], glow: 2.4 } },
    focus: { transform: { position: PIP_HEAD } },
  },
  post: {
    tone_mapping: "agx",
    exposure: 0.18,
    bloom: 0.42,
    bloom_threshold: 1.05,
    bloom_radius: 0.7,
    mist: 0.14,
    grade: { contrast: 1.11, saturation: 1.32, temperature: 0.08, shadows: "#5468a0", highlights: "#ffe8c0", split: 0.28 },
    dof: { focus: "focus", aperture: 2.0, max_blur: 0.016 },
    vignette: 0.18,
    grain: 0.025,
    msaa: 4,
  },
  sequences: [
    {
      name: "afternoon",
      act: 1,
      scenes: [
        {
          name: "hill",
          set: hill,
          shots: [
            shot("hill", {
              name: "establish", duration: 6, focus: PIP_HEAD,
              note: "Wide, slow push over the meadow to Pip alone on the hilltop above his school.",
              camera: { position: [-4.2, 0.7, 9.5], target: [0, 1.2, 0], focal_length: 28 },
              to: { position: [-1.6, 1.05, 5.4], target: [0, 1.15, 0], focal_length: 32 },
              easing: "ease_in_out_sine",
              cast: [act(pip, { clip: "idle", face: "worry", look: 12 }, at(0, 0, 0, -12))],
              beats: [{ name: "alone", at: 1.5, caption: "Every evening, Pip waited for the first star." }],
            }),
            shot("hill", {
              name: "longing", duration: 4, focus: [0, 1.25, 0],
              note: "Medium close-up: Pip looks up, a little sad.",
              camera: { position: [0.8, 1.25, 3.1], target: [0, 1.2, 0], focal_length: 55 },
              to: { position: [0.7, 1.22, 2.8], target: [0, 1.22, 0], focal_length: 57 },
              easing: "ease_in_out_sine",
              cast: [act(pip, { clip: "idle", face: "worry", look: 22 }, at(0, 0, 0, 8))],
              beats: [{ name: "sigh", at: 2, note: "He has never had a friend up there." }],
            }),
            shot("hill", {
              name: "falling", duration: 3, focus: [0, 9, -26],
              note: "Pip's view: a star streaks across the sky and drops toward the school garden.",
              camera: { position: [0, 1.2, 0.6], target: [0, 8, -24], focal_length: 24 },
              move: { preset: "handheld_drift", amount: 0.4 },
              cast: [act(star, { glow: 16, trail: true, face: false }, at(-14, 15, -28, 0, { scale: 4, moves: [{ t: 0, at: [-14, 15, -28] }, { t: 3, at: [9, 3, -24], easing: "ease_in_quad" }] }))],
              beats: [{ name: "streak", at: 0.6, caption: "Until one of them fell." }],
            }),
          ],
        },
        {
          name: "landing",
          set: tree,
          shots: [
            shot("landing", {
              name: "impact", duration: 4, focus: [0.6, 0.2, 0],
              note: "Wide in the school garden: the star thumps down in a puff of sparkles and goes dim.",
              camera: { position: [3.6, 1.5, 6.2], target: [0.3, 0.6, 0], focal_length: 32 },
              cast: [act(star, { glow: 4, burst: true }, at(0.6, 0, 0, -20))],
              tracks: {
                fall: pos("star/body", [[0, [-3, 7, -3], "ease_in_quad"], [0.8, [0, 0.15, 0], "ease_out_quad"], [1.05, [0, 0.32, 0], "ease_in_quad"], [1.3, [0, 0.15, 0]]]),
                burst: scale("star/burst", [[0, [0, 0, 0]], [0.8, [1, 1, 1]], [1.6, [0, 0, 0]]], hold),
                ...starGlow([[0, 16], [0.8, 12], [2.4, 2.5]]),
              },
              beats: [{ name: "land", at: 0.8, note: "Thump." }],
            }),
            shot("landing", {
              name: "surprise", duration: 3, focus: [0, 1.22, 0],
              note: "Close-up: Pip, eyes wide. Something is out there.",
              camera: { position: [0.2, 1.15, 2.95], target: [0, 1.12, 0], focal_length: 50 },
              to: { position: [0.16, 1.15, 2.7], target: [0, 1.13, 0], focal_length: 52 },
              cast: [act(pip, { clip: "idle", face: "oh", glance: 18 }, at(0, 0, 0, 0))],
              beats: [{ name: "oh", at: 0.4 }],
            }),
          ],
        },
      ],
    },
    {
      name: "friends",
      act: 2,
      scenes: [
        {
          name: "tree",
          set: tree,
          shots: [
            shot("tree", {
              name: "meet", duration: 6, focus: [0.2, 0.7, 0.2],
              note: "Low two-shot: the little star blinks up at Pip, who waves hello.",
              camera: { position: [1.9, 0.5, 3.2], target: [0.3, 0.82, 0], focal_length: 32 },
              to: { position: [1.7, 0.52, 2.95], target: [0.3, 0.84, 0], focal_length: 33 },
              easing: "ease_in_out_sine",
              cast: [act(pip, { clip: "wave", face: "smile", look: -10 }, at(-0.25, 0, 0, 32)), act(star, { glow: 2.5 }, at(0.65, 0.15, 0.45, -40))],
              tracks: { tilt: { target: "star/body", property: "rotation", keyframes: [{ t: 0, value: [-10, 0, 0] }, { t: 3, value: [-14, 0, 12], easing: "ease_in_out_sine" }, { t: 6, value: [-10, 0, -6] }] }, blink: blink(2.2) },
              beats: [{ name: "hello", at: 1.2, caption: "\u201cHello, little star.\u201d" }, { name: "blink", at: 2.2 }],
            }),
            shot("tree", {
              name: "hop", duration: 5, focus: [0.6, 0.4, 0],
              note: "Side on: the star tries to jump back to the sky. Each hop is lower. Flop.",
              camera: { position: [0.6, 0.55, 3.4], target: [0.6, 0.55, 0], focal_length: 40 },
              cast: [act(pip, { clip: "idle", face: "content", glance: 25 }, at(-0.9, 0, -0.2, 30)), act(star, { glow: 2.5 }, at(0.7, 0, 0, -10))],
              tracks: {
                hops: pos("star/body", [
                  [0, [0, 0.15, 0], "ease_out_quad"], [0.5, [0.05, 1.0, 0], "ease_in_quad"], [1.0, [0.1, 0.15, 0], "ease_out_quad"],
                  [1.4, [0.15, 0.65, 0], "ease_in_quad"], [1.8, [0.2, 0.15, 0], "ease_out_quad"], [2.1, [0.22, 0.35, 0], "ease_in_quad"],
                  [2.4, [0.24, 0.15, 0], "ease_out_quad"], [2.6, [0.25, 0.2, 0], "ease_in_quad"], [2.8, [0.25, 0.12, 0]],
                ]),
                squash: scale("star/body", [[0, [1, 1, 1]], [2.75, [1, 1, 1]], [2.95, [1.35, 0.6, 1.35]], [3.6, [1.15, 0.85, 1.15]], [5, [1.15, 0.85, 1.15]]]),
              },
              beats: [{ name: "flop", at: 2.8, caption: "It was too tired to fly." }],
            }),
            shot("tree", {
              name: "toss", duration: 3, focus: [0.1, 1.6, 0.2],
              note: "Tilted up: Pip tosses the star as high as he can.",
              camera: { position: [0.3, 0.9, 3.9], target: [0, 1.5, 0], focal_length: 30 },
              cast: [act(pip, { clip: "wave", face: "joy", look: 20 }, at(0, 0, 0, 0)), act(star, { glow: 3 }, at(0, 0, 0, 0))],
              tracks: { arc: pos("star/body", [[0, [0.28, 0.85, 0.3], "ease_out_quad"], [1.5, [0.12, 3.4, 0.2], "ease_in_quad"], [3, [0, 1.62, 0.04]]]) },
              beats: [{ name: "throw", at: 0.2, caption: "So Pip tried to throw it home." }],
            }),
            shot("tree", {
              name: "bonk", duration: 3, focus: [0, 1.3, 0],
              note: "Closer: it bonks off his head, between the ears. Pip shrugs.",
              camera: { position: [0.6, 1.3, 2.9], target: [0.05, 1.3, 0], focal_length: 42 },
              cast: [act(pip, { clip: "shrug", face: "puzzled", look: 8 }, at(0, 0, 0, -5)), act(star, { glow: 3 }, at(0, 0, 0, 0))],
              tracks: {
                bounce: pos("star/body", [[0, [0, 1.62, 0.04], "ease_out_quad"], [0.4, [0.45, 1.95, 0.3], "ease_in_quad"], [1.0, [0.75, 0.15, 0.5], "ease_out_quad"], [1.25, [0.8, 0.28, 0.52], "ease_in_quad"], [1.5, [0.85, 0.15, 0.55]]]),
                spin: { target: "star/body", property: "rotation", keyframes: [{ t: 0, value: [0, 0, 0] }, { t: 1.5, value: [0, 0, -400], easing: "ease_out_cubic" }] },
              },
              beats: [{ name: "bonk", at: 0.05, caption: "Bonk." }],
            }),
          ],
        },
      ],
    },
    {
      name: "home",
      act: 3,
      scenes: [
        {
          name: "joy",
          set: tree,
          shots: [
            shot("joy", {
              name: "glow", duration: 4, focus: [0.25, 0.8, 0.3],
              note: "Over the star: Pip laughs at the mess, and the star glows a little brighter.",
              camera: { position: [1.2, 0.8, 2.9], target: [0.1, 1.05, 0], focal_length: 40 },
              cast: [act(pip, { clip: "idle", face: "smile" }, at(-0.1, 0, 0, 15)), act(star, { glow: 2.5 }, at(0.45, 0.55, 0.6, -35))],
              tracks: { ...starGlow([[0, 2.5], [1.2, 2.5], [3.6, 7]]), float: pos("star/body", [[0, [0, 0, 0], "ease_in_out_sine"], [4, [0, 0.12, 0]]]), blink: blink(1.6) },
              beats: [{ name: "brighter", at: 1.6, caption: "When Pip laughed, it shone a little brighter." }],
            }),
            shot("joy", {
              name: "rise", duration: 6, focus: [0.3, 2, 0],
              note: "Low hero angle: Pip cheers, the star blazes and lifts into the sky.",
              camera: { position: [1.2, 0.3, 3.4], target: [0.15, 1.5, 0], focal_length: 24 },
              to: { position: [1.05, 0.28, 3.6], target: [0.1, 3.2, -0.5], focal_length: 24 },
              easing: "ease_in_out_sine",
              cast: [act(pip, { clip: "cheer", face: "joy", look: 25 }, at(-0.15, 0, 0, 10)), act(star, { glow: 8, burst: true }, at(0.4, 0.6, 0.5, -20))],
              tracks: {
                lift: pos("star/body", [[0, [0, 0, 0]], [0.8, [0, 0.15, 0], "ease_in_cubic"], [6, [-0.2, 6, -2]]]),
                burst: scale("star/burst", [[0, [0, 0, 0]], [0.8, [1, 1, 1]], [2, [0, 0, 0]]], hold),
                ...starGlow([[0, 8], [0.8, 16], [6, 16]]),
              },
              beats: [{ name: "blaze", at: 0.8, caption: "All it needed was a little joy." }],
            }),
          ],
        },
        {
          name: "homeward",
          set: hill,
          shots: [
            shot("homeward", {
              name: "gift", duration: 6, focus: [0, 1.0, 0.3],
              note: "Wide on the hill: the star takes its place in the sky and sends one spark down into Pip's hands.",
              camera: { position: [-2.6, 0.8, 6.4], target: [0.4, 2.6, -3], focal_length: 26 },
              to: { position: [-2.1, 0.95, 5.6], target: [0.3, 2.2, -2.5], focal_length: 27 },
              easing: "ease_in_out_sine",
              cast: [
                act(pip, { clip: "idle", face: "smile", look: 28 }, at(0, 0, 0, 12)),
                act(star, { glow: 16, face: false }, at(3.2, 8.5, -14, 0, { scale: 3 })),
                act(mote, undefined, at(3.2, 8.5, -14, 0, { moves: [{ t: 0.5, at: [3.2, 8.5, -14] }, { t: 5.2, at: [0.04, 0.82, 0.32], easing: "ease_in_out_sine" }] })),
              ],
              tracks: { twinkle: scale("star/body", [[0, [1.4, 1.4, 1.4]], [1, [1.8, 1.8, 1.8]], [2, [1.4, 1.4, 1.4]], [3, [1.8, 1.8, 1.8]], [4, [1.4, 1.4, 1.4]], [5, [1.8, 1.8, 1.8]], [6, [1.4, 1.4, 1.4]]]) },
              beats: [{ name: "spark", at: 0.6, caption: "And it never forgot him." }, { name: "catch", at: 5.2 }],
            }),
            shot("homeward", {
              name: "title", duration: 7, focus: [0, 4, -12],
              note: "End card: behind Pip, looking up at his star. Title.",
              camera: { position: [0.2, 1.35, 4.2], target: [0.4, 4.2, -12], focal_length: 30 },
              to: { position: [0.15, 1.5, 4.6], target: [0.4, 4.6, -12], focal_length: 30 },
              easing: "ease_in_out_sine",
              transition: { fade: { duration: 1 } },
              cast: [
                act(pip, { clip: "idle", face: "smile", look: 30 }, at(0, 0, 0, 180)),
                act(star, { glow: 16, face: false }, at(1.6, 6.2, -12, 0, { scale: 2 })),
              ],
              tracks: {
                twinkle: scale("star/body", [[0, [2, 2, 2]], [1.2, [2.5, 2.5, 2.5]], [2.4, [2, 2, 2]], [3.6, [2.5, 2.5, 2.5]], [4.8, [2, 2, 2]], [6, [2.5, 2.5, 2.5]], [7, [2, 2, 2]]]),
                title_in: { target: "title", property: "opacity", keyframes: [{ t: 0, value: 0 }, { t: 1.6, value: 0, easing: "ease_in_out_sine" }, { t: 3, value: 1 }] },
              },
              beats: [{ name: "end", at: 2.4 }],
            }),
          ],
        },
      ],
    },
  ],
  clips: {
    falling: { title: "A star falls", from: "hill/falling", to: "landing/impact", formats: { vertical: { preset: "x_9x16", framing: "cover" } } },
    hello: { title: "Hello, little star", from: "tree/meet", formats: { portrait: { width: 1080, height: 1350, framing: "cover" }, square: { preset: "x_1x1", framing: "cover" } } },
    bonk: { title: "Too tired to fly", from: "tree/hop", to: "tree/bonk", formats: { vertical: { preset: "x_9x16", framing: "cover" } } },
    rise: { title: "A little joy", from: "joy/rise", to: "homeward/gift", formats: { vertical: { preset: "x_9x16", framing: "cover" }, wide: { preset: "x_16x9" } } },
  },
  exports: { master: { preset: "x_16x9", seamless_loop: false } },
});

// The fox's fur textures and NB3 environment textures.
  short.scene.textures = {
    ...short.scene.textures,
    ...foxTextures,
    fur_orange_albedo: { src: "/showcase/pip-nb3/tex/512/fur_orange_albedo.jpg" },
    fur_cream_albedo: { src: "/showcase/pip-nb3/tex/512/fur_cream_albedo.jpg" },
    canvas_backpack_albedo: { src: "/showcase/pip-nb3/tex/512/canvas_backpack_albedo.jpg" },
    grass_ground_albedo: { src: "/showcase/pip-nb3/tex/512/grass_ground_albedo.jpg" },
    grass_ground_normal: { src: "/showcase/pip-nb3/tex/1k/grass_ground_normal.png" },
    grass_ground_ao: { src: "/showcase/pip-nb3/tex/512/grass_ground_ao.jpg" },
    path_stone_albedo: { src: "/showcase/pip-nb3/tex/512/path_stone_albedo.jpg" },
    path_stone_normal: { src: "/showcase/pip-nb3/tex/1k/path_stone_normal.png" },
    path_stone_ao: { src: "/showcase/pip-nb3/tex/512/path_stone_ao.jpg" },
    stucco_cream_albedo: { src: "/showcase/pip-nb3/tex/512/stucco_cream_albedo.jpg" },
    stucco_cream_normal: { src: "/showcase/pip-nb3/tex/1k/stucco_cream_normal.png" },
    stucco_cream_ao: { src: "/showcase/pip-nb3/tex/512/stucco_cream_ao.jpg" },
    roof_dome_albedo: { src: "/showcase/pip-nb3/tex/512/roof_dome_albedo.jpg" },
    roof_dome_normal: { src: "/showcase/pip-nb3/tex/1k/roof_dome_normal.png" },
    wood_door_painted_albedo: { src: "/showcase/pip-nb3/tex/512/wood_door_painted_albedo.jpg" },
    wood_door_painted_normal: { src: "/showcase/pip-nb3/tex/1k/wood_door_painted_normal.png" },
  };

// The title card floats in front of the end-card camera, drawn over the look.
short.scene.nodes!.title = {
  parent: "set_hill",
  transform: { position: [0.3, 2.65, 1.4], rotation: [12, 0, 0] },
  opacity: 0,
  overlay: true,
  text: { content: "Pip and the Little Star", font: "playfair_display", size: 0.2, align: "center", material: "title" },
};
short.scene.materials!.title = { color: "#4a2f7a", unlit: true };

// Depth of field follows each shot's subject: the focus empty jumps on every cut.
short.scene.timeline!.tracks!.focus = {
  target: "focus",
  property: "position",
  keyframes: short.timeline.shots.map((s) => ({ t: s.start, value: FOCUS[s.id], easing: hold })),
};

export const timeline = short.timeline;
export const scene = short.scene;
export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

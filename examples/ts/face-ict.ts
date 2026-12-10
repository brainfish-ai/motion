/**
 * A second talking head for the face evaluation: the ICT Face Model Light
 * (USC ICT-FaceKit, MIT, see `examples/face/ict/LICENSE.md`) with its 53
 * ARKit-style expression shapes, speaking the same line as
 * `face-realistic.json` with the same phoneme timing and speech-driven life.
 *
 * The model has no textures (the light model ships no albedo), so skin,
 * teeth and eyes are plain materials, there are no lashes (they are cards
 * cut out by a texture), and the hero stays the Rocketbox head.
 * Its mesh is not committed: build it first (fetched from a pinned commit,
 * checksummed), then fill the cues:
 *
 *   node examples/face/ict/build.mjs
 *   node examples/ts/face-ict.ts > examples/face-ict.json
 *   motion-sdk lipsync examples/face/talk.wav --phonemes examples/face/talk.phones.json \
 *     --scene examples/face-ict.json --track talk -o examples/face-ict.json
 *
 * The expression shapes move the lids but never the eyeballs, so each eye is
 * a node turned about the eyeball's centre (`extras.pivot` in the file). The
 * head has no skeleton: the whole mesh turns about a point behind the jaw.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineScene, key, track } from "@motion-sdk/scene";
import { DURATION } from "./face-voice.ts";

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, "..");
const src = "face/ict/head.glb";

/** Eyeball centres from the built file, or the values it writes when it has not been built. */
const pivots: Record<string, [number, number, number]> = {
  EyeWhiteLeft: [0.03156, 0.03613, 0.08049],
  EyeWhiteRight: [-0.03156, 0.03613, 0.08049],
};
if (existsSync(join(examples, src))) {
  const glb = readFileSync(join(examples, src));
  const gltf = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as {
    meshes: { name: string; extras?: { pivot?: [number, number, number] } }[];
  };
  for (const m of gltf.meshes) if (m.extras?.pivot && m.name in pivots) pivots[m.name] = m.extras.pivot;
}

/** Where the skull turns: behind the jaw, about level with the ear canals. */
const pivot: [number, number, number] = [0, -0.02, -0.01];
const less = (a: number[], b: number[]) => a.map((x, i) => Math.round((x - b[i]) * 1e5) / 1e5) as [number, number, number];
const eyeHeight = pivots.EyeWhiteLeft[1];
const lens: [number, number, number] = [0.22, eyeHeight - 0.005, 0.78];
const ahead: [number, number, number] = [-0.18, eyeHeight, 1.4];
const listener: [number, number, number] = [0.14, eyeHeight - 0.01, 1.4];
const ms = (t: number) => Math.round(t * 1000) / 1000;
const duration = Math.round(DURATION * 100) / 100;
const part = (mesh: string, material: string, parent: string, at?: [number, number, number]) => ({
  parent,
  mesh: { geometry: { model: { src, mesh } }, material },
  ...(at ? { transform: { position: at } } : {}),
});

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: lens, target: [0.01, eyeHeight - 0.045, 0.04], fov: 22 },
  environment: { background: { radial_gradient: { inner: "#3b4048", outer: "#101215" } }, reflections: "studio" },
  lighting: {
    rig: null,
    lights: {
      key: { directional: { color: "#fff6ee", intensity: 3.0, direction: [0.5, -0.42, -0.76], cast_shadows: true } },
      fill: { ambient: { color: "#c9d6ea", intensity: 0.22 } },
      catch: { point: { color: "#ffffff", intensity: 0.5, position: less(lens, [0.1, -0.18, 0]), range: 2 } },
      rim: { spot: { color: "#ffd9b8", intensity: 12, position: [0.45, eyeHeight + 0.3, -0.95], target: [0, eyeHeight - 0.05, 0], angle: 22, penumbra: 0.8 } },
    },
    shadows: { softness: 4, strength: 0.75 },
  },
  post: { bloom: 0.04, vignette: 0.25 },
  audio: [{ src: "face/talk.wav" }],
  materials: {
    skin: { color: "#d7a58e", roughness: 0.55, metalness: 0, specular: 0.4, sheen: 0.3, sheen_color: "#ff9a86", sheen_roughness: 0.6 },
    teeth: { color: "#ece4d6", roughness: 0.35, specular: 0.5 },
    // Dark: the mouth is lit like the face, with nothing to shade its inside.
    gums: { color: "#5c262c", roughness: 0.5 },
    sclera: { color: "#ece6df", roughness: 0.15, specular: 0.6 },
    iris: { color: "#5a4030", roughness: 0.15, specular: 0.6 },
    pupil: { color: "#0b0907", roughness: 0.1, specular: 0.7 },
  },
  nodes: {
    ict: {
      face: {
        blink: { every: 2.8, jitter: 0.6, duration: 0.2 },
        eyes: { nodes: ["eye_l", "eye_r"], look_at: "listener", range: [25, 18], saccade: { every: 1.1, size: 2.5 } },
        head: { node: "skull", look_at: "gaze", range: [30, 18], influence: 0.35 },
        speech: {},
      },
    },
    skull: { parent: "ict", transform: { position: pivot } },
    ict_skin: part("Skin", "skin", "skull", less([0, 0, 0], pivot)),
    ict_teeth: part("Teeth", "teeth", "skull", less([0, 0, 0], pivot)),
    ict_gums: part("Gums", "gums", "skull", less([0, 0, 0], pivot)),
    eye_l: { parent: "skull", transform: { position: less(pivots.EyeWhiteLeft, pivot) } },
    eye_r: { parent: "skull", transform: { position: less(pivots.EyeWhiteRight, pivot) } },
    white_l: part("EyeWhiteLeft", "sclera", "eye_l"),
    iris_l: part("IrisLeft", "iris", "eye_l"),
    pupil_l: part("PupilLeft", "pupil", "eye_l"),
    white_r: part("EyeWhiteRight", "sclera", "eye_r"),
    iris_r: part("IrisRight", "iris", "eye_r"),
    pupil_r: part("PupilRight", "pupil", "eye_r"),
    gaze: { transform: { position: ahead } },
    listener: { transform: { position: listener } },
  },
  timeline: {
    duration,
    tracks: {
      gaze: track("gaze", "position", [
        key(0, ahead),
        key(ms(duration * 0.3), [ahead[0] + 0.12, ahead[1] + 0.05, ahead[2]], "ease_in_out_sine"),
        key(ms(duration * 0.62), [ahead[0] - 0.08, ahead[1] - 0.03, ahead[2]], "ease_in_out_sine"),
        key(duration, ahead, "ease_in_out_sine"),
      ]),
    },
    lipsync: {
      talk: {
        target: "ict",
        audio: 0,
        visemes: [],
        // No tongue shapes in this model.
        shapes: { H: { jawOpen: 0.2, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2 } },
        coarticulation: "dominance",
        lead: 0.03,
        attack: 0.07,
        release: 0.09,
        accents: [],
      },
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;

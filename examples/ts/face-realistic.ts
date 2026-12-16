/**
 * A realistic talking head: the Microsoft Rocketbox avatar `Female_Adult_01`
 * (MIT, see `examples/face/rocketbox/LICENSE.md`) with its ARKit blend shapes,
 * scanned-photo textures and skeleton, lip-synced to a voice line.
 *
 * The model's skin joints are driven from scene nodes (`model.bones`): one
 * node per joint from the chest up, at the joint's rest position, so the
 * `face` head look-at, neck share, eye look-at and breathing bend the skin
 * the way they move nodes. The arms come down from the file's T-pose the same
 * way. Mouth, blinks and eye-look shapes are the file's own targets.
 *
 * The mouth is timed to the line's phonemes, with coarticulation (each
 * sound's shape overlaps its neighbours', lips round early and still seal),
 * and the head, eyes, brows and blinks follow the voice (`face.speech`):
 *
 *   node examples/ts/face-realistic.ts > examples/face-realistic.json
 *   motion-sdk lipsync examples/face/talk.wav --phonemes examples/face/talk.phones.json \
 *     --scene examples/face-realistic.json --track talk -o examples/face-realistic.json
 *
 * The skin (`materials.skin.skin`: scattering, pores, wet lips, mouth occlusion
 * and wrinkles) reads maps baked from the head and its blend shapes by
 * `node examples/face/rocketbox/skin.ts`.
 *
 * Without TTS timings, align a transcript instead (`--align rhubarb
 * --transcript <file>`, or `--align mfa`). `--before` prints the scene as it
 * was before speech-driven life and phoneme timing (`face-realistic-before.json`,
 * cues from `--engine builtin`), which the evaluation compares against.
 *
 * The first command also writes the synthesized line `face/talk.wav` (CC0,
 * `face-voice.ts`), its words `face/talk.txt` (a transcript for Rhubarb's
 * `--transcript`) and the time of each of its sounds, `face/talk.phones.json`.
 * `MOTION_SDK_FACE_AUDIO=<wav>` points the scene at another line instead (its
 * length sets the duration); fill its cues the same way, with either engine.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defineScene, key, track } from "@motion-sdk/scene";
import { DURATION, TEXT, phones, speak, wav } from "./face-voice.ts";

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, "..");
const asset = "face/rocketbox";
const glb = readFileSync(join(examples, asset, "head.glb"));
const gltf = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as {
  nodes: { name: string; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  skins: { joints: number[] }[];
};

type M4 = number[];
function trs(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]): M4 {
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
function mul(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

const parentOf = new Map<number, number>();
gltf.nodes.forEach((n, i) => n.children?.forEach((c) => parentOf.set(c, i)));
const world = new Map<number, M4>();
function worldOf(i: number): M4 {
  const n = gltf.nodes[i];
  const local = trs(n.translation, n.rotation, n.scale);
  const p = parentOf.get(i);
  const m = p === undefined ? local : mul(worldOf(p), local);
  world.set(i, m);
  return m;
}
const at = (i: number): [number, number, number] => {
  const m = worldOf(i);
  return [m[12], m[13], m[14]];
};

const byName = new Map(gltf.nodes.map((n, i) => [n.name, i]));
const chest = byName.get("Bip01 Spine2")!;
const joints = new Set(gltf.skins[0].joints);
const id = (name: string) => "j_" + name.replace(/^Bip01 /, "").toLowerCase().replace(/\s+/g, "_");

/** Every joint from the chest up. Clavicles hang from the chest, not the neck, so a head turn leaves the shoulders. */
const rig: { joint: string; id: string; parent: string }[] = [];
(function walk(i: number, parent: string) {
  const name = gltf.nodes[i].name;
  if (joints.has(i)) rig.push({ joint: name, id: id(name), parent });
  for (const c of gltf.nodes[i].children ?? []) {
    walk(c, /Clavicle/.test(gltf.nodes[c].name) ? id("Bip01 Spine2") : joints.has(i) ? id(name) : parent);
  }
})(chest, "ava");

const round = (v: number[]) => v.map((x) => Math.round(x * 1e5) / 1e5) as [number, number, number];
/** Arms down from the T-pose, a little forward. */
const pose: Record<string, [number, number, number]> = {
  j_l_upperarm: [0, -12, -74],
  j_r_upperarm: [0, 12, 74],
  j_l_forearm: [0, -18, 0],
  j_r_forearm: [0, 18, 0],
};
const rigNodes = Object.fromEntries(
  rig.map(({ joint, id, parent }) => {
    const p = at(byName.get(joint)!);
    const q = parent === "ava" ? [0, 0, 0] : at(byName.get(rig.find((r) => r.id === parent)!.joint)!);
    const transform: { position: [number, number, number]; rotation?: [number, number, number] } = {
      position: round([p[0] - q[0], p[1] - q[1], p[2] - q[2]]),
    };
    if (pose[id]) transform.rotation = pose[id];
    return [id, { parent, transform }];
  }),
);
const bones = Object.fromEntries(rig.map(({ joint, id }) => [joint, id]));
const src = `${asset}/head.glb`;
const part = (mesh: string) => ({ model: { src, mesh, bones } });

const voice = process.env.MOTION_SDK_FACE_AUDIO;
const audioPath = voice ?? join(examples, "face/talk.wav");
function wavSeconds(path: string): number {
  const b = readFileSync(path);
  let off = 12;
  let rate = 0;
  let block = 0;
  while (off + 8 <= b.length) {
    const tag = b.toString("ascii", off, off + 4);
    const len = b.readUInt32LE(off + 4);
    if (tag === "fmt ") {
      rate = b.readUInt32LE(off + 12);
      block = b.readUInt16LE(off + 20);
    } else if (tag === "data") return len / (rate * block);
    off += 8 + len + (len & 1);
  }
  throw new Error(`${path}: no data chunk`);
}
const ms = (t: number) => Math.round(t * 1000) / 1000;
const duration = Math.round((voice ? wavSeconds(voice) : DURATION) * 100) / 100;

const eyeHeight = at(byName.get("Bip01 LEye")!)[1];
const lens: [number, number, number] = [0.4, eyeHeight + 0.02, 0.74];
/** Where the head points: past the lens on her right, so the camera sees three quarters. */
const ahead: [number, number, number] = [-0.25, eyeHeight + 0.02, 1.4];
/**
 * Who she talks to: just beside the lens, as in an interview. Eyes held on
 * the lens itself would sit 30 degrees round in their sockets, at the edge
 * of their range, where the range's soft limit flattens the saccades.
 */
const listener: [number, number, number] = [0.21, eyeHeight + 0.01, 1.4];

/**
 * This head's own weights for three visemes. Its pucker moves the lips under
 * 5 mm and never brings the corners in, so rounded vowels also run the
 * stretch shapes backwards; its lower-lip roll alone only parts the lips, so
 * F and V lift the upper lip off the teeth too.
 */
const tuned = {
  E: { jawOpen: 0.25, mouthFunnel: 1, mouthPucker: 1, mouthStretchLeft: -0.8, mouthStretchRight: -0.8 },
  F: { jawOpen: 0.08, mouthPucker: 1, mouthFunnel: 0.7, mouthStretchLeft: -1, mouthStretchRight: -1 },
  G: { jawOpen: 0.08, mouthRollLower: 0.45, mouthUpperUpLeft: 0.5, mouthUpperUpRight: 0.5, mouthShrugUpper: 0.3 },
};
/**
 * With phoneme timing each cue sets the jaw itself (the shapes' `jawOpen` only
 * serves cues without one), so the open shapes part the lips on their own
 * (the jaw no longer does all the talking), and the tongue tip rises for T,
 * D, N, S (B) and L, TH (H).
 */
const shapes = {
  ...tuned,
  B: { jawOpen: 0.12, mouthStretchLeft: 0.25, mouthStretchRight: 0.25, mouthSmileLeft: 0.1, mouthSmileRight: 0.1, tongueUp: 0.3 },
  C: { jawOpen: 0.38, mouthLowerDownLeft: 0.18, mouthLowerDownRight: 0.18, mouthUpperUpLeft: 0.12, mouthUpperUpRight: 0.12, mouthStretchLeft: 0.15, mouthStretchRight: 0.15 },
  D: { jawOpen: 0.75, mouthLowerDownLeft: 0.22, mouthLowerDownRight: 0.22, mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25 },
  H: { jawOpen: 0.3, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2, tongueUp: 0.8 },
};

/** The scene; `before` is how it was without speech-driven life and phoneme timing. */
function build(before: boolean) {
  return defineScene({
    canvas: { width: 1920, height: 1080, fps: 30 },
    camera: { position: lens, target: [0.03, eyeHeight - 0.035, 0.02], fov: 21 },
    environment: { background: { radial_gradient: { inner: "#3b4048", outer: "#101215" } }, reflections: "studio" },
    lighting: {
      rig: null,
      lights: {
        // A soft key from her right, above the lens: short lighting, the far cheek lit.
        key: { directional: { color: "#fff6ee", intensity: 3.0, direction: [0.5, -0.42, -0.76], cast_shadows: true } },
        fill: { ambient: { color: "#c9d6ea", intensity: 0.16 } },
        // A small light just above the lens: the catchlight in both eyes.
        catch: { point: { color: "#ffffff", intensity: 0.5, position: [lens[0] - 0.1, lens[1] + 0.18, lens[2]], range: 2 } },
        // Two rims from behind: warm on the cheek side, cool on the hair.
        rim: { spot: { color: "#ffd9b8", intensity: 12, position: [0.45, eyeHeight + 0.3, -0.95], target: [0, eyeHeight - 0.05, 0], angle: 22, penumbra: 0.8 } },
        rim2: { spot: { color: "#b9cdff", intensity: 9, position: [-0.8, eyeHeight + 0.45, -0.6], target: [0, eyeHeight, 0], angle: 22, penumbra: 0.8 } },
      },
      shadows: { softness: 4, strength: 0.75 },
    },
    post: { bloom: 0.04, vignette: 0.25 },
    audio: [{ src: relative(examples, audioPath) }],
    textures: {
      // `skin_color.jpg` is the scan's colour with the teeth, gums and tongue repainted, and the
      // `skin_*.png` maps are baked from the head's own blend shapes (`face/rocketbox/skin.ts`).
      head_color: { src: `${asset}/skin_color.jpg`, size: 2048 },
      head_normal: { src: `${asset}/head_normal.jpg` },
      head_rough: { src: `${asset}/head_roughness.jpg` },
      body_color: { src: `${asset}/body_color.jpg` },
      body_normal: { src: `${asset}/body_normal.jpg` },
      hair_color: { src: `${asset}/hair_color.jpg` },
      hair_alpha: { src: `${asset}/hair_alpha.jpg` },
      skin_regions: { src: `${asset}/skin_regions.png` },
      skin_shape: { src: `${asset}/skin_shape.png` },
      skin_wrinkles: { src: `${asset}/skin_wrinkles.png`, size: 2048 },
      skin_mask: { src: `${asset}/skin_mask.png` },
    },
    materials: {
      // Skin: the scan's colour, normals and gloss, shaded as skin: light scattered under it,
      // pores, an oily T-zone, wet creased lips, enamel and the mouth's depth, and wrinkles
      // that deepen with the brow, squint and smile shapes.
      skin: {
        map: { texture: "head_color" },
        normal_map: { texture: "head_normal" },
        normal_scale: 0.8,
        metallic_roughness_map: { texture: "head_rough" },
        roughness: 1,
        metalness: 0,
        specular: 0.45,
        skin: {
          regions: { texture: "skin_regions" },
          shape: { texture: "skin_shape" },
          // What `skinMaps` measured on this head: pores 0.7 mm apart, lip creases 1.1 mm.
          pores: { scale: 26 },
          lips: { angle: 0.4, crease_scale: 472 },
          wrinkles: { map: { texture: "skin_wrinkles" }, mask: { texture: "skin_mask" } },
        },
      },
      hair: {
        map: { texture: "hair_color" },
        alpha_map: { texture: "hair_alpha" },
        alpha_cutoff: 0.4,
        double_sided: true,
        roughness: 0.55,
        sheen: 0.4,
        sheen_color: "#ffe2b0",
      },
      body: { map: { texture: "body_color" }, normal_map: { texture: "body_normal" }, roughness: 0.8 },
    },
    nodes: {
      ava: {
        face: {
          // About 26 blinks a minute in conversation (fewer before, when the
          // speech-cued blinks didn't exist), plus those at phrase ends and gaze shifts.
          blink: { every: before ? 3.6 : 2.8, jitter: 0.6, duration: 0.2 },
          eyes: { nodes: ["j_leye", "j_reye"], look_at: "listener", range: [25, 18], saccade: { every: 1.1, size: 2.5 } },
          head: { node: "j_head", neck: "j_neck", look_at: "gaze", range: [30, 18], share: 0.4, influence: 0.35 },
          breathe: { node: "j_spine2", rate: 14, angle: 0.8 },
          ...(before ? {} : { speech: {} }),
        },
      },
      ava_head: { parent: "ava", mesh: { geometry: part("Head"), material: "skin" } },
      ava_hair: { parent: "ava", mesh: { geometry: part("Hair"), material: "hair" } },
      ava_body: { parent: "ava", mesh: { geometry: part("Body"), material: "body" } },
      ...rigNodes,
      // The head drifts after a slowly wandering point.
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
        talk: before
          ? { target: "ava", audio: 0, visemes: [], shapes: tuned }
          : {
              target: "ava",
              audio: 0,
              visemes: [],
              shapes,
              coarticulation: "dominance",
              lead: 0.03,
              attack: 0.07,
              release: 0.09,
              accents: [],
            },
      },
    },
  });
}

export const scene = build(false);
export const before = build(true);

if (import.meta.main) {
  if (!voice) {
    writeFileSync(audioPath, wav(speak()));
    writeFileSync(join(examples, "face/talk.phones.json"), JSON.stringify(phones, null, 1) + "\n");
    writeFileSync(join(examples, "face/talk.txt"), TEXT + "\n");
  }
  console.log(JSON.stringify(process.argv.includes("--before") ? before : scene, null, 2));
}

export default scene;

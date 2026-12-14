/**
 * Physics-driven human hand: the procedural hand from `@motion-sdk/scene/kits`
 * (`humanHand`, baked by scripts/gen-human-hand.ts: a 44k-triangle skin, separate
 * nail plates and 2K skin maps on the 25 WebXR hand joints) skinned live by NVIDIA
 * SCA 2020 unified XPBD rigid-body phalanges with universal/hinge joints and
 * anatomical tendon coupling. The hand turns its palm to the camera, spreads,
 * curls into a fist (the thumb resting on the index finger) and opens, then grasps
 * and lifts a golden sphere with positional static friction. Native renders shade
 * the skin with subsurface scattering; browsers draw the same maps without it.
 */
import { defineScene, key, mesh, track, type Node, type Track } from "@motion-sdk/scene";

// Deliberate 8.5× enlargement of the meter-based glTF hand, not a unit conversion.
const S = 8.5;
const HAND_POS: [number, number, number] = [0.105, 0.92, -0.067];
// EulerRot::XYZ [0, -90, 90] maps glTF (x, y, z) -> (-z, x, -y):
//   +X (back of hand) -> +Y (up, palm faces -Y down)
//   -Y (fingers)      -> +Z (forward)
//   -Z (thumb side)   -> +X (right)
const HAND_ROT: [number, number, number] = [0, -90, 90];

function toWorld(g: [number, number, number]): [number, number, number] {
  return [-g[2] * S + HAND_POS[0], g[0] * S + HAND_POS[1], -g[1] * S + HAND_POS[2]];
}

// Model-space rest origins of the joints in crates/motion-sdk-render/assets/models/human-hand.glb,
// as scripts/gen-human-hand.ts prints them (exact f32 values: a render test compares the two).
const GLTF_JOINTS = {
  wrist: [0.031, 0.056, 0.008],
  "thumb-metacarpal": [0.022, 0.026000002, -0.011999999],
  "thumb-phalanx-proximal": [0.0035509225, -0.0043384805, -0.032498974],
  "thumb-phalanx-distal": [-0.005757925, -0.030403255, -0.046462245],
  "thumb-tip": [-0.010950141, -0.04653621, -0.053879697],
  "index-finger-metacarpal": [0.033999998, 0.025000002, 0.0030000005],
  "index-finger-phalanx-proximal": [0.033499997, -0.032999996, -0.0074999994],
  "index-finger-phalanx-intermediate": [0.027654726, -0.07453425, -0.009676717],
  "index-finger-phalanx-distal": [0.019104224, -0.09799437, -0.01090621],
  "index-finger-tip": [0.012528656, -0.11145781, -0.011611799],
  "middle-finger-metacarpal": [0.035, 0.024, 0.013],
  "middle-finger-phalanx-proximal": [0.034, -0.036, 0.0125],
  "middle-finger-phalanx-intermediate": [0.027598038, -0.08155233, 0.0125],
  "middle-finger-phalanx-distal": [0.017850464, -0.108333565, 0.0125],
  "middle-finger-tip": [0.010836526, -0.122714266, 0.0125],
  "ring-finger-metacarpal": [0.033999998, 0.026000002, 0.0225],
  "ring-finger-phalanx-proximal": [0.031999998, -0.031499997, 0.0315],
  "ring-finger-phalanx-intermediate": [0.025273316, -0.07389138, 0.03409277],
  "ring-finger-phalanx-distal": [0.015158937, -0.09887865, 0.035621054],
  "ring-finger-tip": [0.0076443884, -0.11240997, 0.036448665],
  "pinky-finger-metacarpal": [0.031999998, 0.028, 0.0315],
  "pinky-finger-phalanx-proximal": [0.028499998, -0.022999998, 0.0485],
  "pinky-finger-phalanx-intermediate": [0.02259596, -0.056157604, 0.053159997],
  "pinky-finger-phalanx-distal": [0.014257859, -0.07470303, 0.055766385],
  "pinky-finger-tip": [0.00683899, -0.08646016, 0.05741874],
} as const satisfies Record<string, [number, number, number]>;

type Vec3 = [number, number, number];

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function mid(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
}
function len(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}
function norm(v: Vec3): Vec3 {
  const l = len(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/**
 * Build Euler XYZ degrees so a capsule's local +Y aligns with `yDir` (pStart -> pEnd)
 * and its local +X aligns as closely as possible with `xHint` (flexion hinge axis).
 */
function basisToEulerXYZ(yDir: Vec3, xHint: Vec3): Vec3 {
  const y = norm(yDir);
  const z = norm(cross(xHint, y));
  const x = cross(y, z);
  const radToDeg = 180 / Math.PI;
  const ry = Math.asin(Math.max(-1, Math.min(1, z[0])));
  const rx = Math.atan2(-z[1], z[2]);
  const rz = Math.atan2(-y[0], x[0]);
  return [rx * radToDeg, ry * radToDeg, rz * radToDeg];
}

type Mat3 = [Vec3, Vec3, Vec3]; // columns

function mat(x: Vec3, y: Vec3, z: Vec3): Mat3 {
  return [x, y, z];
}
function mulMV(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
    m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
    m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
  ];
}
function mulMM(a: Mat3, b: Mat3): Mat3 {
  return [mulMV(a, b[0]), mulMV(a, b[1]), mulMV(a, b[2])];
}
/** Euler XYZ degrees (the scene's convention, Rx * Ry * Rz) as a matrix. */
function eulerMat(e: Vec3): Mat3 {
  const [a, b, c] = e.map((d) => (d * Math.PI) / 180);
  const rx: Mat3 = [[1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)]];
  const ry: Mat3 = [[Math.cos(b), 0, -Math.sin(b)], [0, 1, 0], [Math.sin(b), 0, Math.cos(b)]];
  const rz: Mat3 = [[Math.cos(c), Math.sin(c), 0], [-Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  return mulMM(mulMM(rx, ry), rz);
}
function matEuler(m: Mat3): Vec3 {
  return basisToEulerXYZ(m[1], m[0]);
}
/** A capsule's rest frame (local +Y along the bone, +X the flexion axis) turned by `spread`
 * degrees about its local Z (across the palm) and then flexed `curl` degrees about its X. */
function boneFrame(yDir: Vec3, xHint: Vec3, curl: number, spread: number): Mat3 {
  const y = norm(yDir);
  const z = norm(cross(xHint, y));
  const x = norm(cross(y, z));
  return mulMM(mulMM(mat(x, y, z), eulerMat([0, 0, spread])), eulerMat([curl, 0, 0]));
}

const PALM_CENTER: Vec3 = [0.0, 1.24, -0.05];

type FingerDef = {
  id: string;
  prefix: "index-finger" | "middle-finger" | "ring-finger" | "pinky-finger";
  radius: number;
  /** MCP flexion holding the sphere, degrees. */
  mcpTarget: number;
  /** MCP flexion in the fist: each finger curls a little differently. */
  fist: number;
  /** Abduction when the hand spreads, and the slight convergence toward the middle finger in the fist. */
  spread: number;
  converge: number;
  /** Tendon coupling of the PIP to the MCP and the DIP to the PIP. */
  couple: [number, number];
};

const FINGERS: FingerDef[] = [
  { id: "index", prefix: "index-finger", radius: 0.068, mcpTarget: 54, fist: 80, spread: -11, converge: 4, couple: [0.93, 0.7] },
  { id: "middle", prefix: "middle-finger", radius: 0.072, mcpTarget: 56, fist: 86, spread: -2, converge: 0, couple: [0.97, 0.72] },
  { id: "ring", prefix: "ring-finger", radius: 0.068, mcpTarget: 54, fist: 89, spread: 8, converge: -4, couple: [1.0, 0.74] },
  { id: "pinky", prefix: "pinky-finger", radius: 0.058, mcpTarget: 50, fist: 91, spread: 16, converge: -8, couple: [1.03, 0.76] },
];

// --- Choreography -------------------------------------------------------------------------------
// The loop: the hand rises and turns its palm to the camera, spreads, curls into a fist and opens,
// turns back over the sphere, then grasps it, lifts it and puts it down. Every driven body follows
// one pose sampled densely: a finger's key is its world orientation, the palm's turn composed
// with the finger's own curl, which only matches the palm's slerped turn when keyed often.
const SHOW = 8.1;
const DURATION = SHOW + 6.0;
const KEY_STEP = 1 / 15;
const PALM_SHOW: Vec3 = [0.1, 2.0, 1.1];
const PALM_SHOW_ROT: Vec3 = [-90, 0, 0];

const smooth = (a: number, b: number, t: number): number => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

type Pose = { palm: Vec3; turn: number; spread: number; fist: number; grasp: number };

function poseAt(t: number): Pose {
  if (t < SHOW) {
    const up = smooth(0, 1.4, t) * (1 - smooth(6.9, SHOW, t));
    return {
      palm: lerp3(PALM_CENTER, PALM_SHOW, up),
      turn: up,
      spread: smooth(3.2, 3.9, t) * (1 - smooth(4.3, 4.8, t)),
      fist: smooth(4.8, 5.6, t) * (1 - smooth(6.1, 6.9, t)),
      grasp: 0,
    };
  }
  const g = t - SHOW;
  const y = g < 0.5 ? 1.24 + (1.15 - 1.24) * smooth(0, 0.5, g) : g < 4.3 ? 1.15 + (1.92 - 1.15) * smooth(1.3, 2.9, g) : 1.92 + (1.24 - 1.92) * smooth(4.3, 5.4, g);
  return { palm: [PALM_CENTER[0], y, PALM_CENTER[2]], turn: 0, spread: 0, fist: 0, grasp: smooth(0, 1.1, g) * (1 - smooth(4.3, 5.4, g)) };
}

const KEY_TIMES: number[] = [];
for (let i = 0; i * KEY_STEP < DURATION - 1e-6; i++) KEY_TIMES.push(i * KEY_STEP);
KEY_TIMES.push(DURATION);

const palmRot = (p: Pose): Mat3 => eulerMat([PALM_SHOW_ROT[0] * p.turn, PALM_SHOW_ROT[1] * p.turn, PALM_SHOW_ROT[2] * p.turn]);

function boneTrack(id: string, frame: (p: Pose) => Mat3): Track {
  return track(
    id,
    "rotation",
    KEY_TIMES.map((t) => {
      const p = poseAt(t);
      return key(t, matEuler(mulMM(palmRot(p), frame(p))));
    }),
  );
}

const fingerNodes: Record<string, Node> = {};
const fingerTracks: Record<string, Track> = {};
const modelBones: Record<string, string> = {
  wrist: "palm",
  "index-finger-metacarpal": "palm",
  "middle-finger-metacarpal": "palm",
  "ring-finger-metacarpal": "palm",
  "pinky-finger-metacarpal": "palm",
};

for (const f of FINGERS) {
  const pMcp = toWorld(GLTF_JOINTS[`${f.prefix}-phalanx-proximal`]);
  const pPip = toWorld(GLTF_JOINTS[`${f.prefix}-phalanx-intermediate`]);
  const pDip = toWorld(GLTF_JOINTS[`${f.prefix}-phalanx-distal`]);
  const pTip = toWorld(GLTF_JOINTS[`${f.prefix}-tip`]);

  const vProx = sub(pPip, pMcp);
  const vMid = sub(pDip, pPip);
  const vDist = sub(pTip, pDip);

  const proxSeg = len(vProx);
  const midSeg = len(vMid);
  const distSeg = len(vDist);

  const proxId = `${f.id}_prox`;
  const midId = `${f.id}_mid`;
  const distId = `${f.id}_dist`;

  const restProxRot = basisToEulerXYZ(vProx, [1, 0, 0]);

  fingerNodes[proxId] = {
    visible: false,
    transform: { position: mid(pMcp, pPip), rotation: restProxRot },
    mesh: mesh({
      capsule: { radius: f.radius, length: Math.max(0.05, proxSeg - f.radius * 1.4) },
    }),
    body: { type: "dynamic", mass: 0.18, friction: 1.8, bounce: 0.01 },
    joint: {
      parent: "palm",
      kind: "universal",
      anchor: [0, -proxSeg * 0.5, 0],
      axis: [1, 0, 0],
      axis2: [0, 0, 1],
      limits: [-5, 92],
      limits2: [-14, 18],
      stiffness: 18,
      damping: 0.9,
      track_keyframes: true,
    },
  };

  fingerTracks[`${proxId}_curl`] = boneTrack(proxId, (p) =>
    boneFrame(vProx, [1, 0, 0], f.mcpTarget * p.grasp + f.fist * p.fist, f.spread * p.spread + f.converge * p.fist),
  );

  fingerNodes[midId] = {
    visible: false,
    transform: { position: mid(pPip, pDip), rotation: basisToEulerXYZ(vMid, [1, 0, 0]) },
    mesh: mesh({
      capsule: { radius: f.radius * 0.92, length: Math.max(0.04, midSeg - f.radius * 1.3) },
    }),
    body: { type: "dynamic", mass: 0.14, friction: 1.85, bounce: 0.01 },
    joint: {
      parent: proxId,
      kind: "hinge",
      anchor: [0, -midSeg * 0.5, 0],
      axis: [1, 0, 0],
      limits: [0, 102],
      stiffness: 20,
      damping: 0.9,
      couple: { from: proxId, ratio: f.couple[0] },
    },
  };

  fingerNodes[distId] = {
    visible: false,
    transform: { position: mid(pDip, pTip), rotation: basisToEulerXYZ(vDist, [1, 0, 0]) },
    mesh: mesh({
      capsule: { radius: f.radius * 0.82, length: Math.max(0.03, distSeg - f.radius * 1.1) },
    }),
    body: { type: "dynamic", mass: 0.1, friction: 1.9, bounce: 0.01 },
    joint: {
      parent: midId,
      kind: "hinge",
      anchor: [0, -distSeg * 0.5, 0],
      axis: [1, 0, 0],
      limits: [0, 82],
      stiffness: 18,
      damping: 0.9,
      couple: { from: midId, ratio: f.couple[1] },
    },
  };

  modelBones[`${f.prefix}-phalanx-proximal`] = proxId;
  modelBones[`${f.prefix}-phalanx-intermediate`] = midId;
  modelBones[`${f.prefix}-phalanx-distal`] = distId;
  modelBones[`${f.prefix}-tip`] = distId;
}

// Opposing thumb aligned along its bone vectors.
// Axis hint [-0.2, -0.85, 0.45] ensures right-hand-rule +rotation sweeps +Y inward (-X, +Z)
// to oppose the four fingers and cradle the orb.
const pThCmc = toWorld(GLTF_JOINTS["thumb-metacarpal"]);
const pThMcp = toWorld(GLTF_JOINTS["thumb-phalanx-proximal"]);
const pThIp = toWorld(GLTF_JOINTS["thumb-phalanx-distal"]);
const pThTip = toWorld(GLTF_JOINTS["thumb-tip"]);

const vThMeta = sub(pThMcp, pThCmc);
const vThProx = sub(pThIp, pThMcp);
const vThDist = sub(pThTip, pThIp);

const thMetaSeg = len(vThMeta);
const thProxSeg = len(vThProx);
const thDistSeg = len(vThDist);

const THUMB_AXIS_HINT: Vec3 = [-0.2, -0.85, 0.45];
const restThumbRot = basisToEulerXYZ(vThMeta, THUMB_AXIS_HINT);
// In the fist the thumb comes to rest against the side of the index finger.
// The hinge sweeps the thumb toward the fingers (cradling the sphere); the second axis carries it
// across toward the palm.
const THUMB_GRASP = 20;
const THUMB_FIST = 8;
const THUMB_FIST_ACROSS = -15;
// Its first joint bends with it while holding the sphere, and folds the tip in against the index.
const THUMB_PROX_GRASP = 0.9 * THUMB_GRASP;
const THUMB_PROX_FIST = 30;
const thumbMetaFrame = (p: Pose): Mat3 => boneFrame(vThMeta, THUMB_AXIS_HINT, THUMB_GRASP * p.grasp + THUMB_FIST * p.fist, THUMB_FIST_ACROSS * p.fist);
const restThumbMeta = boneFrame(vThMeta, THUMB_AXIS_HINT, 0, 0);
const transpose = (m: Mat3): Mat3 => [
  [m[0][0], m[1][0], m[2][0]],
  [m[0][1], m[1][1], m[2][1]],
  [m[0][2], m[1][2], m[2][2]],
];

fingerNodes.thumb_meta = {
  visible: false,
  transform: { position: mid(pThCmc, pThMcp), rotation: restThumbRot },
  mesh: mesh({ capsule: { radius: 0.088, length: Math.max(0.05, thMetaSeg - 0.1) } }),
  body: { type: "dynamic", mass: 0.22, friction: 1.9, bounce: 0.01 },
  joint: {
    parent: "palm",
    kind: "universal",
    anchor: [0, -thMetaSeg * 0.5, 0],
    axis: [1, 0, 0],
    axis2: [0, 0, 1],
    limits: [-5, 58],
    limits2: [-45, 8],
    stiffness: 22,
    damping: 0.9,
    track_keyframes: true,
  },
};

fingerTracks.thumb_meta_curl = boneTrack("thumb_meta", (p) => thumbMetaFrame(p));

fingerNodes.thumb_prox = {
  visible: false,
  transform: { position: mid(pThMcp, pThIp), rotation: basisToEulerXYZ(vThProx, THUMB_AXIS_HINT) },
  mesh: mesh({ capsule: { radius: 0.082, length: Math.max(0.05, thProxSeg - 0.1) } }),
  body: { type: "dynamic", mass: 0.16, friction: 1.9, bounce: 0.01 },
  joint: {
    parent: "thumb_meta",
    kind: "hinge",
    anchor: [0, -thProxSeg * 0.5, 0],
    axis: [1, 0, 0],
    limits: [-5, 62],
    stiffness: 22,
    damping: 0.9,
    track_keyframes: true,
  },
};

fingerTracks.thumb_prox_curl = boneTrack("thumb_prox", (p) =>
  mulMM(mulMM(thumbMetaFrame(p), transpose(restThumbMeta)), boneFrame(vThProx, THUMB_AXIS_HINT, THUMB_PROX_GRASP * p.grasp + THUMB_PROX_FIST * p.fist, 0)),
);

fingerNodes.thumb_dist = {
  visible: false,
  transform: { position: mid(pThIp, pThTip), rotation: basisToEulerXYZ(vThDist, THUMB_AXIS_HINT) },
  mesh: mesh({ capsule: { radius: 0.076, length: Math.max(0.03, thDistSeg - 0.08) } }),
  body: { type: "dynamic", mass: 0.12, friction: 1.95, bounce: 0.01 },
  joint: {
    parent: "thumb_prox",
    kind: "hinge",
    anchor: [0, -thDistSeg * 0.5, 0],
    axis: [1, 0, 0],
    limits: [0, 58],
    stiffness: 20,
    damping: 0.9,
    couple: { from: "thumb_prox", ratio: 0.75 },
  },
};

modelBones["thumb-metacarpal"] = "thumb_meta";
modelBones["thumb-phalanx-proximal"] = "thumb_prox";
modelBones["thumb-phalanx-distal"] = "thumb_dist";
modelBones["thumb-tip"] = "thumb_dist";

// Both parts of the asset share its skin maps (the nails have their own box in the atlas).
const MAPS = {
  map: { texture: "hand_albedo" },
  normal_map: { texture: "hand_normal" },
  normal_scale: 1,
  metallic_roughness_map: { texture: "hand_orm" },
  occlusion_map: { texture: "hand_orm" },
};

function handPart(part: "skin" | "nails", material: string): Node {
  return {
    transform: { position: HAND_POS, rotation: HAND_ROT, scale: [S, S, S] },
    mesh: mesh({ model: { src: "/models/human-hand.glb", mesh: part, bones: modelBones } }, { material }),
  };
}

const SHOW_TARGET: Vec3 = [0.1, 2.12, 1.1];
const CAM_GRASP = { position: [1.3, 2.3, 3.6] as Vec3, target: [0.2, 1.4, 0.2] as Vec3, fov: 32 };
const CAM_SHOW_LEFT = { position: [-1.65, 2.5, 4.55] as Vec3, target: SHOW_TARGET, fov: 32 };
const CAM_SHOW_FRONT = { position: [0.25, 2.5, 5.1] as Vec3 };
const CAM_SHOW_RIGHT = { position: [2.0, 2.5, 4.5] as Vec3, target: SHOW_TARGET, fov: 32 };
const CAM_SHOW_CLOSE = { position: [1.4, 2.45, 4.1] as Vec3, target: SHOW_TARGET, fov: 30 };

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Articulated hand",
    description:
      "Procedural human hand with subsurface-scattered skin and glossy nails, skinned live by 16 XPBD articulated physics bodies: it turns its palm to the camera, spreads, makes a fist and opens, then grasps and lifts a golden sphere.",
  },
  canvas: { width: 1280, height: 720, fps: 30 },
  environment: {
    background: { radial_gradient: { inner: "#2e3034", outer: "#0b0c0d" } },
    reflections: "studio",
  },
  lighting: {
    rig: null,
    lights: {
      // A warm key against a cool fill and rim.
      key: {
        directional: { direction: [0.7, -0.5, -0.5], color: "#ffeedd", intensity: 1.8, cast_shadows: true },
      },
      cool: { directional: { direction: [-0.8, -0.1, -0.55], color: "#c2d2ea", intensity: 0.5 } },
      rim: {
        spot: {
          position: [-1.7, 3.0, -1.6],
          target: [0.05, 1.9, 0.4],
          color: "#dbe6ff",
          intensity: 16,
          angle: 18,
          penumbra: 0.8,
        },
      },
      fill: { ambient: { color: "#b8c6da", intensity: 0.16 } },
    },
    shadows: { softness: 3, strength: 0.7 },
  },
  post: {
    tone_mapping: "aces",
    bloom: 0.06,
    vignette: 0.22,
  },
  physics: {
    gravity: [0, -9.81, 0],
    ground: 0,
  },
  textures: {
    hand_albedo: { src: "/models/human-hand/albedo.webp", size: 2048 },
    hand_normal: { src: "/models/human-hand/normal.webp" },
    hand_orm: { src: "/models/human-hand/orm.webp" },
    hand_shape: { src: "/models/human-hand/shape.png" },
    hand_zones: { src: "/models/human-hand/zones.png" },
  },
  materials: {
    skin: {
      color: "#ffffff",
      roughness: 1,
      metalness: 0,
      ...MAPS,
      skin: {
        scatter: 0.8,
        translucency: 0.16,
        color: "#e8806a",
        thickness: 40,
        back_scatter: 0.16,
        thin_transmission: 0.05,
        gloss: 0.08,
        gloss_roughness: 0.34,
        oil: 0.9,
        matte: 1.2,
        shape: { texture: "hand_shape" },
        zones: { map: { texture: "hand_zones" }, t_zone: 1.2 },
        pores: { strength: 0.14, scale: 16 },
        micro: { strength: 0.3, scale: 40, hatch: 0.3, hatch_scale: 900 },
        cavity: { from_occlusion: 0.25 },
        warm_occlusion: 0.6,
        edge_translucency: 0.5,
      },
    },
    nail: {
      // The maps hold the bed's own colour; under the key the bright plate would wash it out.
      color: "#c8b4b6",
      roughness: 1,
      metalness: 0,
      ...MAPS,
      clearcoat: 0.6,
      clearcoat_roughness: 0.14,
    },
    orb: {
      preset: "gold",
      roughness: 0.18,
    },
    plinth: {
      color: "#26272a",
      roughness: 0.85,
      metalness: 0,
    },
    floor: {
      color: "#161718",
      roughness: 0.85,
      metalness: 0,
    },
  },
  camera: CAM_GRASP,
  // One continuous move: shots that start where the last one ended never cut.
  shots: [
    { duration: 1.4, camera: CAM_GRASP, to: CAM_SHOW_LEFT, easing: "ease_in_out_cubic" },
    { duration: 2.2, camera: CAM_SHOW_LEFT, via: [CAM_SHOW_FRONT], to: CAM_SHOW_RIGHT, easing: "ease_in_out_sine" },
    { duration: 3.3, camera: CAM_SHOW_RIGHT, to: CAM_SHOW_CLOSE, easing: "ease_in_out_sine" },
    { duration: SHOW - 6.9, camera: CAM_SHOW_CLOSE, to: CAM_GRASP, easing: "ease_in_out_cubic" },
    { duration: DURATION - SHOW, camera: CAM_GRASP },
  ],
  nodes: {
    floor: {
      transform: { position: [0, -0.02, 0] },
      mesh: mesh({ box: { size: [40, 0.04, 40] } }, { material: "floor" }),
    },
    plinth: {
      transform: { position: [0.08, 0.24, 0.34] },
      mesh: mesh(
        { cylinder: { radius: 0.68, height: 0.48 } },
        { material: "plinth" },
      ),
      body: { type: "static", friction: 0.85, bounce: 0.05 },
    },
    orb: {
      transform: { position: [0.08, 0.78, 0.34] },
      mesh: mesh({ sphere: { radius: 0.3 } }, { material: "orb" }),
      body: { type: "dynamic", mass: 0.2, friction: 1.9, bounce: 0.01 },
    },
    // Invisible kinematic palm collider driving the articulated fingers & wrist
    palm: {
      visible: false,
      transform: { position: PALM_CENTER },
      mesh: mesh({ box: { size: [0.68, 0.14, 0.58] } }),
      body: { type: "kinematic", friction: 1.2 },
    },
    // The skin and nails, skinned live by the 16 XPBD physics bodies
    hand_skin: handPart("skin", "skin"),
    hand_nails: handPart("nails", "nail"),
    ...fingerNodes,
  },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      palm_move: track(
        "palm",
        "position",
        KEY_TIMES.map((t) => key(t, poseAt(t).palm)),
      ),
      palm_turn: track(
        "palm",
        "rotation",
        KEY_TIMES.map((t) => key(t, matEuler(palmRot(poseAt(t))))),
      ),
      ...fingerTracks,
    },
  },
});

export default scene;

/**
 * Physics-driven human hand: the procedural hand from `@motion-sdk/scene/kits`
 * (`humanHand`, baked by scripts/gen-human-hand.ts: a 44k-triangle skin, separate
 * nail plates and 2K skin maps on the 25 WebXR hand joints) skinned live by NVIDIA
 * SCA 2020 unified XPBD rigid-body phalanges with universal/hinge joints,
 * anatomical tendon coupling (DIP = 0.72 * PIP), and positional static friction
 * grasping and lifting a golden sphere. Native renders shade the skin with
 * subsurface scattering; browsers draw the same maps without it.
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
 * Rotate vector `v` around unit axis `k` by `angleDeg` (Rodrigues' formula).
 */
function rotateAroundAxis(v: Vec3, k: Vec3, angleDeg: number): Vec3 {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const kv = cross(k, v);
  const d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  return [
    v[0] * c + kv[0] * s + k[0] * d * (1 - c),
    v[1] * c + kv[1] * s + k[1] * d * (1 - c),
    v[2] * c + kv[2] * s + k[2] * d * (1 - c),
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

/**
 * Compute the world Euler XYZ rotation for a capsule rotated by `curlDeg`
 * around its own local +X hinge axis relative to rest `(yDir, xHint)`.
 */
function curledEulerXYZ(yDir: Vec3, xHint: Vec3, curlDeg: number): Vec3 {
  const y = norm(yDir);
  const z = norm(cross(xHint, y));
  const x = norm(cross(y, z));
  const yCurled = rotateAroundAxis(y, x, curlDeg);
  return basisToEulerXYZ(yCurled, x);
}

const PALM_CENTER: Vec3 = [0.0, 1.24, -0.05];

type FingerDef = {
  id: string;
  prefix: "index-finger" | "middle-finger" | "ring-finger" | "pinky-finger";
  radius: number;
  mcpTarget: number;
};

const FINGERS: FingerDef[] = [
  { id: "index", prefix: "index-finger", radius: 0.068, mcpTarget: 54 },
  { id: "middle", prefix: "middle-finger", radius: 0.072, mcpTarget: 56 },
  { id: "ring", prefix: "ring-finger", radius: 0.068, mcpTarget: 54 },
  { id: "pinky", prefix: "pinky-finger", radius: 0.058, mcpTarget: 50 },
];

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
  const graspProxRot = curledEulerXYZ(vProx, [1, 0, 0], f.mcpTarget);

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
      limits: [-5, 88],
      limits2: [-6, 6],
      stiffness: 18,
      damping: 0.9,
      track_keyframes: true,
    },
  };

  // Smoothly ramp curl from open (t=0) to gentle grasp (t=1.1s), hold during lift, release at end.
  fingerTracks[`${proxId}_curl`] = track(proxId, "rotation", [
    key(0.0, restProxRot),
    key(1.1, graspProxRot, "ease_in_out_cubic"),
    key(4.3, graspProxRot, "ease_in_out_cubic"),
    key(5.4, restProxRot, "ease_in_out_cubic"),
    key(6.0, restProxRot, "ease_in_out_cubic"),
  ]);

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
      couple: { from: proxId, ratio: 0.95 },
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
      couple: { from: midId, ratio: 0.72 },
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
const graspThumbRot = curledEulerXYZ(vThMeta, THUMB_AXIS_HINT, 20);

fingerNodes.thumb_meta = {
  visible: false,
  transform: { position: mid(pThCmc, pThMcp), rotation: restThumbRot },
  mesh: mesh({ capsule: { radius: 0.088, length: Math.max(0.05, thMetaSeg - 0.1) } }),
  body: { type: "dynamic", mass: 0.22, friction: 1.9, bounce: 0.01 },
  joint: {
    parent: "palm",
    kind: "hinge",
    anchor: [0, -thMetaSeg * 0.5, 0],
    axis: [1, 0, 0],
    limits: [-5, 58],
    stiffness: 22,
    damping: 0.9,
    track_keyframes: true,
  },
};

fingerTracks.thumb_meta_curl = track("thumb_meta", "rotation", [
  key(0.0, restThumbRot),
  key(1.1, graspThumbRot, "ease_in_out_cubic"),
  key(4.3, graspThumbRot, "ease_in_out_cubic"),
  key(5.4, restThumbRot, "ease_in_out_cubic"),
  key(6.0, restThumbRot, "ease_in_out_cubic"),
]);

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
    couple: { from: "thumb_meta", ratio: 0.9 },
  },
};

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

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Articulated hand",
    description:
      "Procedural human hand with subsurface-scattered skin and glossy nails, skinned live by 16 XPBD articulated physics bodies grasping and lifting a golden sphere.",
  },
  canvas: { width: 1280, height: 720, fps: 30 },
  environment: {
    background: { radial_gradient: { inner: "#2e3034", outer: "#0b0c0d" } },
    reflections: "studio",
  },
  lighting: {
    rig: null,
    lights: {
      key: {
        directional: { direction: [-0.3, -0.72, -0.62], color: "#e9eef6", intensity: 2.0, cast_shadows: true },
      },
      rim: {
        spot: {
          position: [-1.7, 2.7, -1.5],
          target: [0.05, 1.5, 0.25],
          color: "#ffc493",
          intensity: 18,
          angle: 16,
          penumbra: 0.8,
        },
      },
      fill: { ambient: { color: "#d5dae2", intensity: 0.2 } },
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
    hand_albedo: { src: "/models/human-hand/albedo.jpg", size: 2048 },
    hand_normal: { src: "/models/human-hand/normal.jpg" },
    hand_orm: { src: "/models/human-hand/orm.jpg" },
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
        cavity: { from_occlusion: 0.25 },
      },
    },
    nail: {
      color: "#ffffff",
      roughness: 1,
      metalness: 0,
      ...MAPS,
      clearcoat: 0.3,
      clearcoat_roughness: 0.22,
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
  camera: {
    position: [1.3, 2.3, 3.6],
    target: [0.2, 1.4, 0.2],
    fov: 32,
  },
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
    duration: 6.0,
    loop: "loop",
    tracks: {
      palm_lift: track("palm", "position", [
        key(0.0, [PALM_CENTER[0], 1.24, PALM_CENTER[2]]),
        key(0.5, [PALM_CENTER[0], 1.15, PALM_CENTER[2]], "ease_in_out_cubic"),
        key(1.3, [PALM_CENTER[0], 1.15, PALM_CENTER[2]], "ease_in_out_cubic"),
        key(2.9, [PALM_CENTER[0], 1.92, PALM_CENTER[2]], "ease_in_out_cubic"),
        key(4.3, [PALM_CENTER[0], 1.92, PALM_CENTER[2]], "ease_in_out_cubic"),
        key(5.4, [PALM_CENTER[0], 1.24, PALM_CENTER[2]], "ease_in_out_cubic"),
        key(6.0, [PALM_CENTER[0], 1.24, PALM_CENTER[2]], "ease_in_out_cubic"),
      ]),
      ...fingerTracks,
    },
  },
});

export default scene;

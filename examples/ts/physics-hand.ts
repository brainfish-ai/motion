/**
 * Physics-driven human hand: the MIT-licensed WebXR generic-hand right.glb
 * (25 skeletal joints) skinned live by NVIDIA SCA 2020 unified XPBD rigid-body
 * phalanges with universal/hinge joints, anatomical tendon coupling
 * (DIP = 0.72 * PIP), and positional static friction grasping and lifting a
 * golden sphere.
 */
import { defineScene, key, mesh, track, type Node, type Track } from "@motion-sdk/scene";

// Deliberate 8.5× enlargement of the meter-based glTF hand, not a unit conversion.
const S = 8.5;
const HAND_POS: [number, number, number] = [0.06, 0.92, -0.05];
// EulerRot::XYZ [0, -90, 90] maps glTF (x, y, z) -> (-z, x, -y):
//   +X (back of hand) -> +Y (up, palm faces -Y down)
//   -Y (fingers)      -> +Z (forward)
//   -Z (thumb side)   -> +X (right)
const HAND_ROT: [number, number, number] = [0, -90, 90];

function toWorld(g: [number, number, number]): [number, number, number] {
  return [-g[2] * S + HAND_POS[0], g[0] * S + HAND_POS[1], -g[1] * S + HAND_POS[2]];
}

// Extracted from crates/motion-sdk-render/assets/models/webxr-right-hand.glb.
// All 25 joints are siblings under an identity Armature, so these translations
// are also model-space rest origins. Local bytes match upstream generic-hand/right.glb:
// https://github.com/immersive-web/webxr-input-profiles/tree/f4992299601614adbfefd398dc8e281556bb7444/packages/assets/profiles/generic-hand
// SHA-256: 291790c14f7f88a7f9bd35330c47392ed8e8d395ae6728f4bb7089f1bc1f2b96
const GLTF_JOINTS = {
  wrist: [0.03912608325481415, 0.0557754710316658, 0.009157166816294193],
  "thumb-metacarpal": [0.019968364387750626, 0.019817044958472252, -0.018871333450078964],
  "thumb-phalanx-proximal": [0.00481843389570713, -0.003443179652094841, -0.035798557102680206],
  "thumb-phalanx-distal": [-0.004585755988955498, -0.027347808703780174, -0.05775536596775055],
  "thumb-tip": [-0.009786000475287437, -0.035902559757232666, -0.06874145567417145],
  "index-finger-metacarpal": [0.03206225484609604, 0.026562729850411415, -0.0010055825114250183],
  "index-finger-phalanx-proximal": [0.031809624284505844, -0.03277326375246048, -0.014393509365618229],
  "index-finger-phalanx-intermediate": [0.028575610369443893, -0.07797905057668686, -0.012864758260548115],
  "index-finger-phalanx-distal": [0.026357045397162437, -0.10214458405971527, -0.011534457094967365],
  "index-finger-tip": [0.02696692943572998, -0.11364199221134186, -0.010267862118780613],
  "middle-finger-metacarpal": [0.03307197242975235, 0.02666912041604519, 0.005729736760258675],
  "middle-finger-phalanx-proximal": [0.03658292442560196, -0.035871148109436035, 0.0074312640354037285],
  "middle-finger-phalanx-intermediate": [0.032104648649692535, -0.08233999460935593, 0.011797464452683926],
  "middle-finger-phalanx-distal": [0.029333308339118958, -0.1095801442861557, 0.014843099750578403],
  "middle-finger-tip": [0.030362674966454506, -0.12163221836090088, 0.016459546983242035],
  "ring-finger-metacarpal": [0.03307197242975235, 0.028784943744540215, 0.017254691570997238],
  "ring-finger-phalanx-proximal": [0.03259677812457085, -0.028918316587805748, 0.026622410863637924],
  "ring-finger-phalanx-intermediate": [0.028241273015737534, -0.0705389752984047, 0.03591826930642128],
  "ring-finger-phalanx-distal": [0.02495747059583664, -0.09611240774393082, 0.04234936088323593],
  "ring-finger-tip": [0.024183854460716248, -0.10779665410518646, 0.04467983543872833],
  "pinky-finger-metacarpal": [0.029706250876188278, 0.021701911464333534, 0.03215574100613594],
  "pinky-finger-phalanx-proximal": [0.02543490007519722, -0.01812036707997322, 0.044211260974407196],
  "pinky-finger-phalanx-intermediate": [0.021008837968111038, -0.05162744224071503, 0.05152463912963867],
  "pinky-finger-phalanx-distal": [0.018154209479689598, -0.07062774151563644, 0.05811206251382828],
  "pinky-finger-tip": [0.01736442930996418, -0.08213148266077042, 0.06108821928501129],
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

// Opposing thumb aligned along its real WebXR bone vectors.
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
const graspThumbRot = curledEulerXYZ(vThMeta, THUMB_AXIS_HINT, 42);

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

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Articulated hand",
    description:
      "Anatomical WebXR human hand mesh skinned live by 16 XPBD articulated physics bodies grasping and lifting a golden sphere.",
  },
  canvas: { width: 1280, height: 720, fps: 30 },
  lighting: { rig: "studio_soft", rig_intensity: 1.35 },
  post: {
    tone_mapping: "aces",
    bloom: 0.22,
  },
  physics: {
    gravity: [0, -9.81, 0],
    ground: 0,
  },
  materials: {
    skin: {
      color: "#d9a384",
      roughness: 0.54,
      metalness: 0.0,
    },
    orb: {
      preset: "gold",
      roughness: 0.18,
    },
    plinth: {
      color: "#1e2638",
      roughness: 0.45,
      metalness: 0.15,
    },
    floor: {
      color: "#111622",
      roughness: 0.78,
      metalness: 0.05,
    },
  },
  camera: {
    position: [2.5, 2.0, 2.3],
    target: [0.05, 1.05, 0.25],
    fov: 36,
  },
  nodes: {
    floor: {
      transform: { position: [0, -0.02, 0] },
      mesh: mesh({ box: { size: [12, 0.04, 12] } }, { material: "floor" }),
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
    // Real WebXR human hand mesh skinned live by the 16 XPBD physics bodies
    hand_mesh: {
      transform: {
        position: HAND_POS,
        rotation: HAND_ROT,
        scale: [S, S, S],
      },
      mesh: mesh(
        {
          model: {
            src: "/models/webxr-right-hand.glb",
            bones: modelBones,
          },
        },
        { material: "skin" },
      ),
    },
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

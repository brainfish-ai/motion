import {
  defineScene,
  mesh,
  track,
  key,
  type Node,
} from "@motion-sdk/scene";
import { asciiPost } from "@motion-sdk/shader";

/**
 * 533 — Colour ASCII Cat
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `asciiPost()` from `@motion-sdk/shader` (zero-wasm `stage: "post"`
 * 5×7 bitmap glyph WGSL pass) rendering a luminous symmetrical tabby cat face
 * with glowing emerald-turquoise eyes, striped forehead, pink nose, and long
 * sweeping white whiskers on a pitch-black terminal canvas.
 */

const nodes: Record<string, Node> = {};

nodes.cat = { transform: { position: [0, -0.15, 0] } };

// Rounded golden-amber tabby head + cream chin & muzzle puffs
nodes.head = {
  parent: "cat",
  mesh: mesh({ sphere: { radius: 2.38, segments: 32 } }, { material: "tabbyAmber" }),
  transform: { position: [0, 0.0, 0], scale: [1.14, 0.94, 0.88] },
};
nodes.muzzleL = {
  parent: "cat",
  mesh: mesh({ sphere: { radius: 0.72 } }, { material: "furCream" }),
  transform: { position: [-0.52, -0.95, 1.65], scale: [1.22, 0.85, 0.72] },
};
nodes.muzzleR = {
  parent: "cat",
  mesh: mesh({ sphere: { radius: 0.72 } }, { material: "furCream" }),
  transform: { position: [0.52, -0.95, 1.65], scale: [1.22, 0.85, 0.72] },
};
nodes.chin = {
  parent: "cat",
  mesh: mesh({ sphere: { radius: 0.82 } }, { material: "furCream" }),
  transform: { position: [0, -1.52, 1.32], scale: [1.15, 0.78, 0.75] },
};
nodes.noseBridge = {
  parent: "cat",
  mesh: mesh({ box: { size: [0.76, 1.35, 0.55] } }, { material: "furCream" }),
  transform: { position: [0, -0.15, 1.88] },
};

// Dark tabby forehead stripes (classic M-mark & cheek stripes)
for (let s = -2; s <= 2; s++) {
  nodes[`stripe${s + 2}`] = {
    parent: "cat",
    mesh: mesh({ box: { size: [0.22, 1.55, 0.25] } }, { material: "tabbyStripe" }),
    transform: {
      position: [s * 0.46, 1.25 - Math.abs(s) * 0.14, 1.75 - Math.abs(s) * 0.22],
      rotation: [18, s * 10, s * -8],
    },
  };
}

// Pointed triangular ears with rosy inner triangles
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`ear${s}`] = {
    parent: "cat",
    transform: { position: [side * 1.72, 2.02, -0.1], rotation: [0, 0, side * -18] },
  };
  nodes[`earOuter${s}`] = {
    parent: `ear${s}`,
    mesh: mesh({ cone: { radius: 1.08, height: 2.15, segments: 4 } }, { material: "tabbyDark" }),
    transform: { rotation: [0, 45, 0], scale: [1.0, 1.0, 0.5] },
  };
  nodes[`earInner${s}`] = {
    parent: `ear${s}`,
    mesh: mesh({ cone: { radius: 0.68, height: 1.48, segments: 4 } }, { material: "earPink" }),
    transform: { position: [0, -0.1, 0.34], rotation: [0, 45, 0], scale: [1.0, 1.0, 0.35] },
  };
}

// Huge luminous emerald-turquoise eyes with dark vertical slit pupils & specular glints
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`eyeSocket${s}`] = {
    parent: "cat",
    mesh: mesh({ sphere: { radius: 0.84 } }, { material: "tabbyStripe" }),
    transform: { position: [side * 1.12, -0.05, 1.58], scale: [1.14, 0.9, 0.48], rotation: [0, side * 16, side * 8] },
  };
  nodes[`iris${s}`] = {
    parent: "cat",
    mesh: mesh({ sphere: { radius: 0.72 } }, { material: "eyeEmerald" }),
    transform: { position: [side * 1.12, -0.05, 1.72], scale: [1.08, 0.85, 0.45], rotation: [0, side * 16, side * 8] },
  };
  nodes[`pupil${s}`] = {
    parent: "cat",
    mesh: mesh({ sphere: { radius: 0.38 } }, { material: "pupilBlack" }),
    transform: { position: [side * 1.1, -0.05, 2.04], scale: [0.52, 1.38, 0.35] },
  };
  nodes[`glint${s}`] = {
    parent: "cat",
    mesh: mesh({ sphere: { radius: 0.16 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 1.1 - 0.18, 0.16, 2.18] },
  };
}

// Pink triangular nose
nodes.nose = {
  parent: "cat",
  mesh: mesh({ cone: { radius: 0.34, height: 0.38, segments: 4 } }, { material: "nosePink" }),
  transform: { position: [0, -0.82, 2.28], rotation: [0, 45, 180], scale: [1.15, 0.9, 0.55] },
};

// 8 sweeping crisp white whiskers (4 left, 4 right)
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`whiskers${s}`] = {
    parent: "cat",
    transform: { position: [side * 0.72, -1.02, 2.08] },
  };
  for (let w = 0; w < 4; w++) {
    const angle = (w - 1.5) * 6.5;
    nodes[`w_${s}_${w}`] = {
      parent: `whiskers${s}`,
      mesh: mesh({ cylinder: { radius: 0.014, height: 4.1, segments: 6 } }, { material: "whiskerWhite" }),
      transform: {
        position: [side * 2.0, (w - 1.5) * -0.22, 0.05],
        rotation: [0, 0, 90 + side * angle],
      },
    };
  }
}

export default defineScene({
  camera: {
    position: [0, 0.0, 9.6],
    target: [0, 0.0, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: "dramatic_noir",
    rig_intensity: 0.22,
    lights: {
      key: {
        directional: {
          direction: [0.0, -0.35, -0.94],
          color: "#ffe8c6",
          intensity: 1.4,
        },
      },
      rim: {
        directional: {
          direction: [0.0, 0.65, -0.75],
          color: "#e6b888",
          intensity: 0.45,
        },
      },
    },
  },
  materials: {
    tabbyAmber: { color: "#a66c32", roughness: 0.85 },
    tabbyDark: { color: "#684020", roughness: 0.88 },
    tabbyStripe: { color: "#140e0a", roughness: 0.92 },
    furCream: { color: "#d6ccb8", roughness: 0.82 },
    earPink: { color: "#a85250", roughness: 0.8, emissive: "#582224", emissive_intensity: 0.2 },
    eyeEmerald: { color: "#2ec492", roughness: 0.2, emissive: "#1cb480", emissive_intensity: 0.85 },
    pupilBlack: { color: "#020406", roughness: 0.2 },
    nosePink: { color: "#e66472", roughness: 0.55, emissive: "#9c3242", emissive_intensity: 0.3 },
    whiskerWhite: { color: "#d8dcd6", emissive: "#a8b0aa", emissive_intensity: 0.55 },
  },
  nodes,
  post: {
    exposure: 0.88,
    passes: [
      asciiPost({
        cols: 148,
        color: 1.25,
        boost: 1.1,
        bg: [0.0, 0.0, 0.0],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      catTilt: track("cat", "rotation", [
        key(0, [0, -8, -3]),
        key(1.5, [4, 6, 3], "ease_in_out_sine"),
        key(3.0, [-3, 0, -2], "ease_in_out_sine"),
        key(4.5, [3, -6, 3], "ease_in_out_sine"),
        key(6.0, [0, -8, -3], "ease_in_out_sine"),
      ]),
      pupilLDilate: track("pupilL", "scale", [
        key(0, [0.52, 1.38, 0.35]),
        key(1.5, [0.85, 1.38, 0.35], "ease_in_out_sine"),
        key(3.0, [0.46, 1.38, 0.35], "ease_in_out_sine"),
        key(4.5, [0.82, 1.38, 0.35], "ease_in_out_sine"),
        key(6.0, [0.52, 1.38, 0.35], "ease_in_out_sine"),
      ]),
      pupilRDilate: track("pupilR", "scale", [
        key(0, [0.52, 1.38, 0.35]),
        key(1.5, [0.85, 1.38, 0.35], "ease_in_out_sine"),
        key(3.0, [0.46, 1.38, 0.35], "ease_in_out_sine"),
        key(4.5, [0.82, 1.38, 0.35], "ease_in_out_sine"),
        key(6.0, [0.52, 1.38, 0.35], "ease_in_out_sine"),
      ]),
      earLTwitch: track("earL", "rotation", [
        key(0, [0, 0, 18]),
        key(2.2, [0, 0, 18]),
        key(2.4, [0, 0, 28], "ease_out_cubic"),
        key(2.7, [0, 0, 18], "ease_in_out_sine"),
        key(6.0, [0, 0, 18]),
      ]),
      whiskerLWave: track("whiskersL", "rotation", [
        key(0, [0, 0, -2]),
        key(3.0, [0, 0, 4], "ease_in_out_sine"),
        key(6.0, [0, 0, -2], "ease_in_out_sine"),
      ]),
      whiskerRWave: track("whiskersR", "rotation", [
        key(0, [0, 0, 2]),
        key(3.0, [0, 0, -4], "ease_in_out_sine"),
        key(6.0, [0, 0, 2], "ease_in_out_sine"),
      ]),
    },
  },
});

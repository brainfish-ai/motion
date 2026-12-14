import {
  defineScene,
  mesh,
  track,
  key,
  type Node,
} from "@motion-sdk/scene";

/**
 * 227 — Low-Poly Feast (Medieval Banquet)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Crisp flat-shaded (`shading: "flat"`) low-poly medieval banquet hall with
 * tapestries, glowing wall sconces, crimson feast table laden with faceted
 * grapes & golden goblets, crowned royal guests, white-hatted chef, and a
 * giant roasted turkey hoisted across the foreground on a giant carving fork.
 */

const nodes: Record<string, Node> = {};

// Deep plum medieval hall back wall + crimson & emerald tapestries + gold trim
nodes.wall = {
  mesh: mesh({ box: { size: [22, 11, 0.5] } }, { material: "hallWall" }),
  transform: { position: [0, 2.8, -5.2] },
};
for (let i = 0; i < 7; i++) {
  const x = -6.9 + i * 2.3;
  nodes[`tap${i}`] = {
    mesh: mesh({ box: { size: [1.32, 5.2, 0.16] } }, { material: i % 2 === 0 ? "tapRed" : "tapGreen" }),
    transform: { position: [x, 3.2, -4.88] },
  };
  nodes[`pillar${i}`] = {
    mesh: mesh({ box: { size: [0.18, 9.0, 0.34] } }, { material: "goldWood" }),
    transform: { position: [x + 1.15, 3.0, -4.75] },
  };
}
// Glowing banquet wall candles
for (let c = 0; c < 9; c++) {
  const x = -6.0 + c * 1.5;
  const h = 1.1 + (c % 3) * 0.35;
  nodes[`candle${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.08, height: h, segments: 6 } }, { material: "candleWax" }),
    transform: { position: [x, 1.5 + h * 0.5, -3.7] },
  };
  nodes[`flame${c}`] = {
    mesh: mesh({ icosahedron: { radius: 0.14 } }, { material: "candleFlame" }),
    transform: { position: [x, 1.6 + h, -3.7], scale: [0.7, 1.5, 0.7] },
  };
}

// Long crimson feast table with gold trim border
nodes.tableCloth = {
  mesh: mesh({ box: { size: [14.5, 2.6, 3.6] } }, { material: "tableCrimson" }),
  transform: { position: [0.5, -2.2, 0.4] },
};
nodes.tableGold = {
  mesh: mesh({ box: { size: [14.6, 0.12, 3.68] } }, { material: "goldTrim" }),
  transform: { position: [0.5, -0.95, 0.4] },
};
// Large decorative platter on left + plates of faceted green & purple grapes + golden goblets
nodes.platter = {
  mesh: mesh({ cylinder: { radius: 1.45, height: 0.16, segments: 12 } }, { material: "silverMetal" }),
  transform: { position: [-3.4, -0.82, 0.95], scale: [1.35, 1, 0.78] },
};
for (let g = 0; g < 12; g++) {
  const a = (g / 12) * Math.PI * 2;
  nodes[`garnish${g}`] = {
    mesh: mesh({ icosahedron: { radius: 0.18 } }, { material: g % 2 === 0 ? "leafGreen" : "tapRed" }),
    transform: { position: [-3.4 + Math.cos(a) * 1.55, -0.7, 0.95 + Math.sin(a) * 0.88] },
  };
}
const fruitPlates: Array<[number, number, string]> = [
  [-0.95, 1.05, "grapeGreen"],
  [0.95, 1.05, "grapePurple"],
  [2.95, 1.05, "grapeGreen"],
  [4.85, 1.05, "grapePurple"],
];
fruitPlates.forEach(([px, pz, mat], pi) => {
  nodes[`plate${pi}`] = {
    mesh: mesh({ cylinder: { radius: 0.72, height: 0.08, segments: 10 } }, { material: "plateWhite" }),
    transform: { position: [px, -0.85, pz] },
  };
  for (let b = 0; b < 7; b++) {
    const a = (b / 6) * Math.PI * 2;
    const r = b === 0 ? 0 : 0.34;
    nodes[`grape_${pi}_${b}`] = {
      mesh: mesh({ icosahedron: { radius: 0.19 } }, { material: mat }),
      transform: { position: [px + Math.cos(a) * r, -0.68 + (b === 0 ? 0.18 : 0), pz + Math.sin(a) * r] },
    };
  }
});
// Golden goblets & rolls
for (const [gx, gz] of [
  [-4.1, 1.3],
  [-0.1, 1.25],
  [3.75, 1.2],
] as const) {
  nodes[`gobStem_${gx}`] = {
    mesh: mesh({ cylinder: { radius: 0.07, height: 0.52, segments: 6 } }, { material: "goldTrim" }),
    transform: { position: [gx, -0.58, gz] },
  };
  nodes[`gobCup_${gx}`] = {
    mesh: mesh({ cylinder: { radius: 0.24, height: 0.36, segments: 7 } }, { material: "goldTrim" }),
    transform: { position: [gx, -0.22, gz] },
  };
}

// --- Left: Low-poly white-hatted chef with mustache & cleaver ---
nodes.chef = { transform: { position: [-5.5, -1.35, -0.6], rotation: [0, 18, 0] } };
nodes.chefBody = {
  parent: "chef",
  mesh: mesh({ cylinder: { radius: 0.56, height: 1.5, segments: 7 } }, { material: "chefWhite" }),
  transform: { position: [0, 0.7, 0] },
};
nodes.chefHead = {
  parent: "chef",
  mesh: mesh({ cylinder: { radius: 0.44, height: 0.88, segments: 7 } }, { material: "skinDark" }),
  transform: { position: [0, 1.85, 0] },
};
nodes.chefNose = {
  parent: "chef",
  mesh: mesh({ icosahedron: { radius: 0.14 } }, { material: "noseWarm" }),
  transform: { position: [0.06, 1.85, 0.44] },
};
nodes.chefStache = {
  parent: "chef",
  mesh: mesh({ box: { size: [0.56, 0.16, 0.18] } }, { material: "hairDark" }),
  transform: { position: [0.04, 1.62, 0.44] },
};
nodes.chefToqueBase = {
  parent: "chef",
  mesh: mesh({ cylinder: { radius: 0.48, height: 0.38, segments: 8 } }, { material: "chefWhite" }),
  transform: { position: [0, 2.42, 0] },
};
for (let p = 0; p < 4; p++) {
  const a = (p / 4) * Math.PI * 2 + 0.4;
  nodes[`chefPuff${p}`] = {
    parent: "chef",
    mesh: mesh({ icosahedron: { radius: 0.36 } }, { material: "chefWhite" }),
    transform: { position: [Math.cos(a) * 0.28, 2.75, Math.sin(a) * 0.22] },
  };
}
nodes.cleaver = {
  parent: "chef",
  mesh: mesh({ box: { size: [0.72, 0.36, 0.06] } }, { material: "silverMetal" }),
  transform: { position: [-0.62, 1.25, 0.58], rotation: [0, 0, -28] },
};

// --- Back row: 4 royal medieval low-poly banquet guests (including crowned King!) ---
function addGuest(
  id: string,
  opts: { x: number; y: number; z: number; robe: string; skin: string; hat: "crown" | "redCap" | "greenCap"; armsUp?: boolean },
) {
  nodes[id] = { transform: { position: [opts.x, opts.y, opts.z] } };
  nodes[`${id}Body`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.58, height: 1.5, segments: 7 } }, { material: opts.robe }),
    transform: { position: [0, 0.72, 0] },
  };
  nodes[`${id}Collar`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.48, height: 0.16, segments: 8 } }, { material: "goldTrim" }),
    transform: { position: [0, 1.5, 0] },
  };
  nodes[`${id}Head`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.42, height: 0.85, segments: 7 } }, { material: opts.skin }),
    transform: { position: [0, 2.02, 0] },
  };
  nodes[`${id}Nose`] = {
    parent: id,
    mesh: mesh({ icosahedron: { radius: 0.13 } }, { material: "noseWarm" }),
    transform: { position: [0, 2.0, 0.42] },
  };
  for (const side of [-1, 1]) {
    nodes[`${id}Eye${side > 0 ? "R" : "L"}`] = {
      parent: id,
      mesh: mesh({ box: { size: [0.1, 0.14, 0.06] } }, { material: "hairDark" }),
      transform: { position: [side * 0.15, 2.14, 0.4] },
    };
  }
  if (opts.hat === "crown") {
    nodes[`${id}Crown`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.44, height: 0.34, segments: 6 } }, { material: "goldTrim" }),
      transform: { position: [0, 2.58, 0] },
    };
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      nodes[`${id}Spike${k}`] = {
        parent: id,
        mesh: mesh({ cone: { radius: 0.14, height: 0.34, segments: 4 } }, { material: "goldTrim" }),
        transform: { position: [Math.cos(a) * 0.36, 2.86, Math.sin(a) * 0.36] },
      };
    }
  } else {
    nodes[`${id}Cap`] = {
      parent: id,
      mesh: mesh({ cone: { radius: 0.48, height: 0.56, segments: 7 } }, { material: opts.hat === "redCap" ? "tapRed" : "tapGreen" }),
      transform: { position: [0, 2.66, 0] },
    };
    nodes[`${id}Stache`] = {
      parent: id,
      mesh: mesh({ box: { size: [0.56, 0.16, 0.16] } }, { material: "hairDark" }),
      transform: { position: [0, 1.78, 0.42] },
    };
  }
  if (opts.armsUp) {
    for (const side of [-1, 1]) {
      nodes[`${id}Arm${side > 0 ? "R" : "L"}`] = {
        parent: id,
        mesh: mesh({ box: { size: [0.24, 0.92, 0.24] } }, { material: opts.robe }),
        transform: { position: [side * 0.64, 1.85, 0.18], rotation: [0, 0, side * 22] },
      };
    }
  }
}

addGuest("noble1", { x: 0.85, y: -1.15, z: -1.5, robe: "tapGreen", skin: "skinDark", hat: "redCap", armsUp: true });
addGuest("king", { x: 2.35, y: -0.75, z: -2.0, robe: "tableCrimson", skin: "skinLight", hat: "crown", armsUp: true });
addGuest("noble2", { x: 4.1, y: -1.1, z: -1.6, robe: "tapGreen", skin: "skinDark", hat: "greenCap" });
addGuest("noble3", { x: 5.75, y: -1.05, z: -1.4, robe: "tapRed", skin: "skinWarm", hat: "redCap" });

// --- HERO FOREGROUND: Giant silver carving fork + giant roasted low-poly turkey ---
nodes.forkRig = { transform: { position: [0.0, 0.42, 2.05], rotation: [0, 0, -4] } };

// Giant crimson royal sleeve & faceted hand holding the fork from the right
nodes.giantSleeve = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.44, height: 4.5, segments: 7 } }, { material: "tableCrimson" }),
  transform: { position: [4.75, -0.35, 0.4], rotation: [0, 0, 84] },
};
nodes.giantCuff = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.48, height: 0.18, segments: 8 } }, { material: "goldTrim" }),
  transform: { position: [2.52, -0.14, 0.4], rotation: [0, 0, 84] },
};
nodes.giantHand = {
  parent: "forkRig",
  mesh: mesh({ icosahedron: { radius: 0.62 } }, { material: "skinWarm" }),
  transform: { position: [1.92, -0.02, 0.42], scale: [1.35, 0.78, 0.85] },
};
nodes.ringRuby = {
  parent: "forkRig",
  mesh: mesh({ icosahedron: { radius: 0.13 } }, { material: "tapRed" }),
  transform: { position: [1.65, -0.18, 0.92] },
};

// Giant silver carving fork handle + 4 long curved tines
nodes.forkHandle = {
  parent: "forkRig",
  mesh: mesh({ box: { size: [4.8, 0.22, 0.12] } }, { material: "silverMetal" }),
  transform: { position: [0.35, -0.18, 0.25], rotation: [0, 0, -4] },
};
for (let t = 0; t < 4; t++) {
  nodes[`tine${t}`] = {
    parent: "forkRig",
    mesh: mesh({ box: { size: [3.2, 0.08, 0.08] } }, { material: "silverMetal" }),
    transform: {
      position: [-3.3, -0.02 + (t - 1.5) * 0.16, 0.25 + (t - 1.5) * 0.14],
      rotation: [0, 0, -7],
    },
  };
}

// Giant golden-brown faceted roasted turkey perched on the tines!
nodes.turkey = { parent: "forkRig", transform: { position: [-2.65, 0.72, 0.22], rotation: [0, 12, -10], scale: [0.8, 0.8, 0.8] } };
nodes.turkeyBody = {
  parent: "turkey",
  mesh: mesh({ icosahedron: { radius: 1.05 } }, { material: "roastTurkey" }),
  transform: { scale: [1.45, 0.88, 0.92] },
};
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`drum${s}`] = {
    parent: "turkey",
    mesh: mesh({ cone: { radius: 0.42, height: 1.15, segments: 6 } }, { material: "roastDark" }),
    transform: { position: [-1.15, 0.36 + side * 0.16, side * 0.48], rotation: [0, 0, 58] },
  };
  nodes[`bone${s}`] = {
    parent: "turkey",
    mesh: mesh({ cylinder: { radius: 0.1, height: 0.46, segments: 6 } }, { material: "chefWhite" }),
    transform: { position: [-1.72, 0.72 + side * 0.16, side * 0.48], rotation: [0, 0, 58] },
  };
}
// Green rosemary herb sprigs along the turkey's back
for (let h = 0; h < 4; h++) {
  nodes[`herb${h}`] = {
    parent: "turkey",
    mesh: mesh({ box: { size: [0.42, 0.14, 0.16] } }, { material: "leafGreen" }),
    transform: { position: [-0.45 + h * 0.34, 0.84, 0.05], rotation: [0, 22 * h, 18] },
  };
}

export default defineScene({
  camera: {
    position: [0.15, 1.35, 10.6],
    target: [0.15, 0.6, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#261433" },
  },
  lighting: {
    rig: "dramatic_noir",
    rig_intensity: 0.35,
    lights: {
      key: {
        directional: {
          direction: [-0.35, -0.7, -0.62],
          color: "#ffbe72",
          intensity: 1.25,
          cast_shadows: true,
        },
      },
      warmBounce: {
        directional: {
          direction: [0.55, 0.3, -0.75],
          color: "#e67432",
          intensity: 0.42,
        },
      },
    },
  },
  materials: {
    hallWall: { color: "#2d1a3d", roughness: 0.92, shading: "flat" },
    tapRed: { color: "#a42038", roughness: 0.88, shading: "flat" },
    tapGreen: { color: "#1c7a62", roughness: 0.88, shading: "flat" },
    goldWood: { color: "#8c5424", roughness: 0.85, shading: "flat" },
    tableCrimson: { color: "#9c1934", roughness: 0.86, shading: "flat" },
    goldTrim: { color: "#e8b434", roughness: 0.42, metalness: 0.35, shading: "flat" },
    silverMetal: { color: "#d6e2ec", roughness: 0.25, metalness: 0.65, shading: "flat" },
    plateWhite: { color: "#e6e0d4", roughness: 0.72, shading: "flat" },
    chefWhite: { color: "#ece6dc", roughness: 0.85, shading: "flat" },
    grapeGreen: { color: "#8eb834", roughness: 0.62, shading: "flat" },
    grapePurple: { color: "#681d46", roughness: 0.62, shading: "flat" },
    leafGreen: { color: "#2c7c3c", roughness: 0.78, shading: "flat" },
    roastTurkey: { color: "#df8626", roughness: 0.58, shading: "flat" },
    roastDark: { color: "#b44d1c", roughness: 0.62, shading: "flat" },
    skinLight: { color: "#e8a874", roughness: 0.82, shading: "flat" },
    skinWarm: { color: "#d88a56", roughness: 0.82, shading: "flat" },
    skinDark: { color: "#9c5e3a", roughness: 0.82, shading: "flat" },
    noseWarm: { color: "#e46848", roughness: 0.8, shading: "flat" },
    hairDark: { color: "#261a24", roughness: 0.9, shading: "flat" },
    candleWax: { color: "#f6ecd4", roughness: 0.75, shading: "flat" },
    candleFlame: { color: "#fff6b0", emissive: "#ffd252", emissive_intensity: 2.2, shading: "flat" },
  },
  nodes,
  post: {
    exposure: 0.82,
    bloom: 0.22,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      forkLift: track("forkRig", "position", [
        key(0, [-0.5, -0.35, 2.05]),
        key(1.5, [-0.15, 0.32, 2.05], "ease_out_cubic"),
        key(3.0, [0.05, 0.45, 2.05], "ease_in_out_sine"),
        key(4.5, [0.55, 0.62, 2.05], "ease_in_out_cubic"),
        key(6.0, [-0.5, -0.35, 2.05], "ease_in_out_cubic"),
      ]),
      forkTilt: track("forkRig", "rotation", [
        key(0, [0, 0, -10]),
        key(1.5, [0, 0, -4], "ease_out_cubic"),
        key(3.0, [0, 0, -3], "ease_in_out_sine"),
        key(4.5, [0, 0, 5], "ease_in_out_cubic"),
        key(6.0, [0, 0, -10], "ease_in_out_cubic"),
      ]),
      kingGasp: track("king", "position", [
        key(0, [2.35, -0.75, -2.0]),
        key(1.8, [2.35, -0.62, -2.0], "ease_out_cubic"),
        key(3.0, [2.35, -0.75, -2.0], "ease_in_out_sine"),
        key(4.4, [2.35, -0.58, -2.0], "ease_out_cubic"),
        key(6.0, [2.35, -0.75, -2.0], "ease_in_out_sine"),
      ]),
    },
  },
});

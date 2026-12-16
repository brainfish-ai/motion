/** Off Register — three passes of ink resolve into a three-axis instrument. */
import { defineScene, key, mesh, shape, text, track, type Node, type Vec3 } from "@motion-sdk/scene";

const PARAMS = {
  seed: 17,
  paper: "#f4e9d0", ink: "#182729", teal: "#00877c", vermilion: "#d44625",
  outer: 2.58, middle: 1.97, inner: 1.38, tube: 0.145, ball: 0.73,
  cut: 1.8, lock: 3.8,
  bank: 55 / 30, // cradle hinge starts at frame 55, after its pins are seated at the cut
  // The brand stamps at frame 90, while the gimbal is still swinging: the viewer
  // reads "Motion SDK" for 3 s instead of 1.9 s, and it lands on motion, not a hold.
  title: 90 / 30,
} as const;
const P = PARAMS;

function rule(x: number, y: number, width: number, height: number, material = "ink"): Node {
  return { transform: { position: [x, y, -3.5] }, mesh: shape({ rect: [width, height] }, { material }) };
}
function caption(content: string, x: number, y: number, size: number, parent?: string, display = false, align: "left" | "right" = "left"): Node {
  return { parent, transform: { position: [x, y, 0] }, text: text(content, {
    font: display ? "display_black" : "jetbrains_mono", material: "ink", size, align,
    letter_spacing: display ? -0.045 : 0,
  }) };
}
function impression(radius: number, material: string, solid = false): Node {
  return { parent: "proof", mesh: shape(solid ? { circle: radius } : { circle: radius, stroke: 2 * P.tube }, { material }) };
}
function race(parent: string, radius: number, material: string): Node {
  // Native tori lie in XZ; face the camera before applying the gimbal rotations.
  return { parent, transform: { rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius, tube: P.tube } }, { material }) };
}
function pin(parent: string, x: number, y: number, length: number): Node {
  return { parent, transform: { position: [x, y, 0], rotation: [0, 0, x ? 90 : 0] },
    mesh: mesh({ cylinder: { radius: 0.09, height: length } }, { material: "steel" }) };
}
function stamp(target: string, at: number, enter: boolean) {
  return track(target, "opacity", [key(0, enter ? 0 : 1, { steps: 1 }), key(at, enter ? 1 : 0)]);
}
function register(target: string, offset: Vec3, start: number) {
  return track(target, "position", [key(start, offset, { steps: 3 }), key(start + 0.48, [0, 0, 0])]);
}
/** Swing to `peak`, settle on `final`, then keep drifting by `drift` to the end: no frozen last second. */
function hinge(target: string, start: number, peak: Vec3, final: Vec3, drift: Vec3 = [0, 0, 0]) {
  return track(target, "rotation", [key(start, [0, 0, 0], "ease_in_out_cubic"),
    key(start + 1.12, peak, "ease_in_out_sine"), key(P.lock + 0.25, final, "linear"),
    key(6, [final[0] + drift[0], final[1] + drift[1], final[2] + drift[2]])]);
}

export const scene = defineScene({
  version: "0.1", seed: P.seed,
  meta: { title: "Off Register", description: "A three-colour press proof finds register, then breaks the plane as a polished gyroscope." },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 12] },
  environment: {
    background: { radial_gradient: { inner: "#f8efdb", outer: "#e3d2ae" } },
    reflections: "studio",
  },
  lighting: { rig: "studio_soft" }, post: { msaa: 4, grain: 0.035, vignette: 0.16 },
  materials: {
    ink: { color: P.ink, unlit: true }, teal: { color: P.teal, unlit: true }, red: { color: P.vermilion, unlit: true },
    gunmetal: { color: "#334449", metalness: 0.68, roughness: 0.24 },
    enamel: { color: P.teal, metalness: 0.42, roughness: 0.22 },
    lacquer: { color: P.vermilion, metalness: 0.36, roughness: 0.26 },
    steel: { color: "#bcc9ca", metalness: 0.89, roughness: 0.14 },
  },
  nodes: {
    // The press furniture never moves: a stable page against which to read depth.
    slug: caption("MOTION SDK  /  LAUNCH FILM", -7.6, 3.9, 0.4), folio: caption("NO. 03", 7.6, 3.9, 0.4, undefined, false, "right"),
    mast_rule: rule(0, 3.4, 15.2, 0.052), foot_rule: rule(0, -3.38, 15.2, 0.052),
    swatch_k: rule(6.08, -3.84, 0.54, 0.28), swatch_t: rule(6.7, -3.84, 0.54, 0.28, "teal"),
    swatch_v: rule(7.32, -3.84, 0.54, 0.28, "red"),
    proof_copy: {}, off: caption("Off", -7.55, 1.06, 1.6, "proof_copy", true),
    register: caption("Register", -7.55, -0.88, 1.36, "proof_copy", true),
    plate: caption("01  /  SEPARATION", -7.6, -3.9, 0.4, "proof_copy"),
    hero_copy: {}, motion: caption("Motion", -7.55, 1.06, 1.62, "hero_copy", true),
    sdk: caption("SDK", -7.55, -0.91, 1.62, "hero_copy", true),
    imprint: caption("02  /  ASSEMBLY", -7.6, -3.9, 0.4, "hero_copy"),

    instrument: { transform: { position: [4.1, 0, 0] } }, proof: { parent: "instrument" },
    black_plate: impression(P.outer, "ink"), blue_plate: impression(P.middle, "teal"),
    red_plate: impression(P.inner, "red"), dot: impression(P.ball, "ink", true),
    mechanism: { parent: "instrument" }, cradle: { parent: "mechanism" },
    yoke: { parent: "cradle" }, rotor: { parent: "yoke" },
    outer_race: race("cradle", P.outer, "gunmetal"), middle_race: race("yoke", P.middle, "enamel"),
    inner_race: race("rotor", P.inner, "lacquer"),
    jewel: { parent: "rotor", mesh: mesh({ sphere: { radius: P.ball } }, { material: "steel" }) },
    // Each opposing pair lies on its child's hinge axis, so the pins stay seated.
    fittings: { parent: "cradle" }, spindle_l: pin("fittings", -2.275, 0, 0.61), spindle_r: pin("fittings", 2.275, 0, 0.61),
    trunnions: { parent: "yoke" }, pin_t: pin("trunnions", 0, 1.675, 0.59), pin_b: pin("trunnions", 0, -1.675, 0.59),
    shaft: { parent: "rotor" }, axle: pin("shaft", 0, 0, 2 * P.inner),
  },
  timeline: { duration: 6, loop: "once", tracks: {
    blue_register: register("blue_plate", [-0.46, 0.31, 0], 0.48),
    red_register: register("red_plate", [0.43, -0.34, 0], 0.82),
    lift_ink: stamp("proof", P.cut, false), strike_metal: stamp("mechanism", P.cut, true),
    // Each pivot's pins seat before its hinge moves: 1.80 < 1.833, 2.10 < 2.14, 2.367 < 2.39.
    seat_x: stamp("fittings", P.cut, true), seat_y: stamp("trunnions", 63 / 30, true), seat_core: stamp("shaft", 71 / 30, true),
    // After the lock the cradle precesses slowly and the rotor keeps spinning (~1 rev / 4 s).
    bank: hinge("cradle", P.bank, [12, -39, -32], [10, -24, -24], [0, -9, 0]),
    pitch: hinge("yoke", 2.14, [58, 0, 0], [44, 0, 0]), yaw: hinge("rotor", 2.39, [0, -109, 0], [0, -63, 0], [0, -175, 0]),
    pull_proof: stamp("proof_copy", P.title, false), sign: stamp("hero_copy", P.title, true),
    seat: track("instrument", "position", [key(P.lock - 0.2, [4.1, 0, 0], "ease_in_out_quart"), key(P.lock + 0.1, [3.76, 0, 0])]),
  } },
  exports: { landscape: { preset: "x_16x9", seamless_loop: false }, gif: { preset: "x_gif", quality: "standard", seamless_loop: false } },
});

export default scene;

/**
 * The rainy street's modelled actors: a woman smoking on the bench and two
 * cars, built with the modelling kits (`@motion-sdk/scene/kits`). Shared by
 * the mesh and the splat versions of the scene.
 */
import { humanoid, poses, sedan, type Part } from "@motion-sdk/scene/kits";
import type { Vec3 } from "@motion-sdk/scene";

/** Bench seat height above the pavement (the pavement top is at y = 0.15). */
export const seat = 0.43;
/** Where the woman's feet-level origin sits: on the pavement, in front of the bench back. */
export const womanAt: Vec3 = [-2.2, 0.15, -4.82];

export const woman = humanoid({
  sex: "female",
  height: 1.66,
  pose: poses.smoking({ seatHeight: seat }),
  cigarette: true,
  voxel: 0.034,
  outfit: { top: "dress", bottom: "none", shoes: "boots", hair: "bun" },
});

/** The cigarette tip in the woman's space (smoke rises from here). */
export const tip: Vec3 = woman.cigaretteTip ?? [0.13, 0.82, 0.2];

export const sedanKit = sedan({ style: "sedan", detail: 40 });
export const wagonKit = sedan({ style: "wagon", detail: 40 });

/** Material role to scene material, per object. */
export const womanMaterials = { skin: "skin", hair: "hair", top: "dress", bottom: "dress", shoes: "boots", eye: "eye", cigarette: "cigarette", ember: "ember" };
export const carMaterials = (paint: string, lightsOn: boolean) => ({
  paint,
  glass: "car_glass",
  trim: "trim_car",
  chrome: "chrome",
  tyre: "tyre",
  rim: "rim",
  headlight: lightsOn ? "headlight" : "headlight_off",
  taillight: lightsOn ? "taillight" : "taillight_off",
  plate: "plate",
  underbody: "underbody",
});

export const triangles = (parts: Part[]) => parts.reduce((n, p) => n + (p.mesh.indices.length / 3) * (p.at?.length ?? 1), 0);

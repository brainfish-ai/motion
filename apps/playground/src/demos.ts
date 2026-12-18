import type { Scene } from "@motion-sdk/scene";

import splatCornerCode from "../../docs/examples/splats.json?raw";

import viralScene from "../../../examples/ts/viral-x-loop";
import viralCode from "../../../examples/ts/viral-x-loop.ts?raw";

import slideScene from "../../../examples/ts/slide-hero";
import slideCode from "../../../examples/ts/slide-hero.ts?raw";

import interactiveScene from "../../../examples/ts/interactive-state-machine";
import interactiveCode from "../../../examples/ts/interactive-state-machine.ts?raw";

import physicsClothScene from "../../../examples/ts/physics-cloth";
import physicsClothCode from "../../../examples/ts/physics-cloth.ts?raw";

import physicsFlagScene from "../../../examples/ts/physics-flag";
import physicsFlagCode from "../../../examples/ts/physics-flag.ts?raw";

import physicsDemolitionScene from "../../../examples/ts/physics-demolition";
import physicsDemolitionCode from "../../../examples/ts/physics-demolition.ts?raw";

import physicsFloodScene from "../../../examples/ts/physics-flood";
import physicsFloodCode from "../../../examples/ts/physics-flood.ts?raw";

import physicsHandScene from "../../../examples/ts/physics-hand";
import physicsHandCode from "../../../examples/ts/physics-hand.ts?raw";

import rigOctopusScene from "../../../examples/ts/rig-octopus";
import rigOctopusCode from "../../../examples/ts/rig-octopus.ts?raw";

import svgPainterScene from "../../../examples/ts/svg-painter";
import svgPainterCode from "../../../examples/ts/svg-painter.ts?raw";

import cityBlockScene from "../../../examples/ts/city-block";
import cityBlockCode from "../../../examples/ts/city-block.ts?raw";

import worldTasteValleyScene from "../../../examples/ts/world-taste-valley";
import worldTasteValleyCode from "../../../examples/ts/world-taste-valley.ts?raw";

import worldTasteMeadowScene from "../../../examples/ts/world-taste-meadow";
import worldTasteMeadowCode from "../../../examples/ts/world-taste-meadow.ts?raw";

import orbitalBoosterScene from "../../../examples/ts/orbital-booster";
import orbitalBoosterCode from "../../../examples/ts/orbital-booster.ts?raw";

import launchPromoScene from "../../../examples/ts/launch-promo";
import launchPromoCode from "../../../examples/ts/launch-promo.ts?raw";

import cometOrbScene from "../../../examples/ts/comet-orb";
import cometOrbCode from "../../../examples/ts/comet-orb.ts?raw";

import monaLisaScene, { gaze as monaLisaGaze } from "../../../examples/ts/mona-lisa-eyes";
import type { PointerGaze } from "@motion-sdk/scene/gaze";
import monaLisaCode from "../../../examples/ts/mona-lisa-eyes.ts?raw";

import { scene as helloOrbScene } from "../../../examples/ts/hello-orb";
import helloOrbCode from "../../../examples/ts/hello-orb.ts?raw";

import vrPanoramasScene from "../../../examples/ts/vr-panoramas";
import vrPanoramasCode from "../../../examples/ts/vr-panoramas.ts?raw";

import polarExplorerScene from "../../../examples/ts/polar-explorer";
import polarExplorerCode from "../../../examples/ts/polar-explorer.ts?raw";

import bharatanatyamScene from "../../../examples/ts/bharatanatyam";
import bharatanatyamCode from "../../../examples/ts/bharatanatyam.ts?raw";

import kalaripayattuScene from "../../../examples/ts/kalaripayattu";
import kalaripayattuCode from "../../../examples/ts/kalaripayattu.ts?raw";

export type DemoCategory = "Showcase" | "Motion & UI" | "Interactive" | "Physics" | "Characters & Worlds";

export interface DemoCredit {
  label?: string;
  project: string;
  projectHref: string;
  author?: string;
  handle?: string;
  handleHref?: string;
  license: string;
  licenseHref: string;
  note?: string;
}

export interface DemoEntry {
  id: string;
  label: string;
  category: DemoCategory;
  file: string;
  scene: Scene;
  code: string;
  duration: number;
  /** Uses the opt-in @motion-sdk/core/fur bundle (shell/fin fur, meshopt, wireframe). */
  fur?: boolean;
  /** Uses the opt-in @motion-sdk/core/controlnet bundle (runtime BVH, clay/depth/normal/pose passes; `&view=quad`). */
  controlnet?: boolean;
  /** Eyes (and a frame) that follow the pointer, driven by @motion-sdk/core/gaze. */
  gaze?: PointerGaze;
  /** Visible attribution for ported demos or external assets. */
  credit?: DemoCredit;
}

const POLAR_EXPLORER_CREDIT: DemoCredit = {
  label: "Assets",
  project: "Z-Image-Turbo (Apache-2.0)",
  projectHref: "https://huggingface.co/Tongyi-MAI/Z-Image-Turbo",
  license: "TRELLIS.2 (MIT)",
  licenseHref: "https://huggingface.co/microsoft/TRELLIS.2-4B",
  note: "Blender 5.0 retopology & 27-bone rig · meshoptimizer (MIT)",
};

const INDIAN_DANCE_CREDIT: DemoCredit = {
  label: "Dancer",
  project: "Quaternius mannequins",
  projectHref: "https://quaternius.com",
  author: "Quaternius",
  license: "CC0 1.0",
  licenseHref: "https://creativecommons.org/publicdomain/zero/1.0/",
  note: "Costume (scripts/dress-dancers.mjs) and BVH clips: MIT OR Apache-2.0",
};

const WORLD_TASTE_CREDIT: DemoCredit = {
  project: "world-taste",
  projectHref: "https://github.com/StarKnightt/world-taste",
  author: "Prasenjit",
  handle: "@prasenx",
  handleHref: "https://x.com/prasenx",
  license: "MIT",
  licenseHref: "https://github.com/StarKnightt/world-taste/blob/main/LICENSE",
};

const durationOf = (scene: Scene, fallback = 6): number => {
  const d = scene.timeline?.duration;
  return typeof d === "number" && d > 0 ? d : fallback;
};

const demo = (
  id: string,
  label: string,
  category: DemoCategory,
  file: string,
  scene: Scene,
  code: string,
): DemoEntry => ({
  id,
  label,
  category,
  file,
  scene,
  code: code.trimEnd(),
  duration: durationOf(scene),
});

export const DEMO_CATEGORIES: readonly DemoCategory[] = [
  "Showcase",
  "Motion & UI",
  "Interactive",
  "Physics",
  "Characters & Worlds",
];

export const DEMOS: readonly DemoEntry[] = [
  // Same order as the website's /demos page (apps/docs/lib/demos.mjs).
  {
    ...demo("polar-explorer", "Polar explorer", "Showcase", "examples/ts/polar-explorer.ts", polarExplorerScene, polarExplorerCode),
    fur: true,
    credit: POLAR_EXPLORER_CREDIT,
  },
  {
    ...demo("bharatanatyam", "Bharatanatyam", "Showcase", "examples/ts/bharatanatyam.ts", bharatanatyamScene, bharatanatyamCode),
    controlnet: true,
    credit: INDIAN_DANCE_CREDIT,
  },
  {
    ...demo("kalaripayattu", "Kalaripayattu", "Showcase", "examples/ts/kalaripayattu.ts", kalaripayattuScene, kalaripayattuCode),
    controlnet: true,
    credit: INDIAN_DANCE_CREDIT,
  },
  { ...demo("mona-lisa-eyes", "Mona Lisa", "Showcase", "examples/ts/mona-lisa-eyes.ts", monaLisaScene, monaLisaCode), gaze: monaLisaGaze },
  demo("launch-promo", "Launch promo: Off Register", "Motion & UI", "examples/ts/launch-promo.ts", launchPromoScene, launchPromoCode),
  demo("comet-orb", "Comet orb", "Motion & UI", "examples/ts/comet-orb.ts", cometOrbScene, cometOrbCode),
  demo("viral-x-loop", "Viral X loop", "Motion & UI", "examples/ts/viral-x-loop.ts", viralScene, viralCode),
  demo("slide-hero", "Slide hero", "Motion & UI", "examples/ts/slide-hero.ts", slideScene, slideCode),
  demo("hello-orb", "Hello orb", "Motion & UI", "examples/ts/hello-orb.ts", helloOrbScene, helloOrbCode),
  demo(
    "interactive-state-machine",
    "Interactive CTA orb",
    "Interactive",
    "examples/ts/interactive-state-machine.ts",
    interactiveScene,
    interactiveCode,
  ),
  demo("physics-cloth", "Cloth simulation", "Physics", "examples/ts/physics-cloth.ts", physicsClothScene, physicsClothCode),
  demo("physics-flag", "Flag wind dynamics", "Physics", "examples/ts/physics-flag.ts", physicsFlagScene, physicsFlagCode),
  demo(
    "physics-demolition",
    "Demolition",
    "Physics",
    "examples/ts/physics-demolition.ts",
    physicsDemolitionScene,
    physicsDemolitionCode,
  ),
  demo("physics-flood", "Flash flood", "Physics", "examples/ts/physics-flood.ts", physicsFloodScene, physicsFloodCode),
  demo(
    "physics-hand",
    "Articulated hand",
    "Physics",
    "examples/ts/physics-hand.ts",
    physicsHandScene,
    physicsHandCode,
  ),
  demo(
    "orbital-booster",
    "Heavy-lift booster",
    "Characters & Worlds",
    "examples/ts/orbital-booster.ts",
    orbitalBoosterScene,
    orbitalBoosterCode,
  ),
  demo("rig-octopus", "Rigged octopus", "Characters & Worlds", "examples/ts/rig-octopus.ts", rigOctopusScene, rigOctopusCode),
  demo("svg-painter", "SVG painter", "Characters & Worlds", "examples/ts/svg-painter.ts", svgPainterScene, svgPainterCode),
  // Gaussian splats: the opt-in splat bundle loads for this scene.
  demo(
    "splat-corner",
    "Splat corner",
    "Characters & Worlds",
    "apps/docs/examples/splats.json",
    JSON.parse(splatCornerCode) as Scene,
    splatCornerCode,
  ),
  demo("city-block", "City block", "Characters & Worlds", "examples/ts/city-block.ts", cityBlockScene, cityBlockCode),
  {
    ...demo(
      "world-taste-valley",
      "World taste: the valley",
      "Characters & Worlds",
      "examples/ts/world-taste-valley.ts",
      worldTasteValleyScene,
      worldTasteValleyCode,
    ),
    credit: WORLD_TASTE_CREDIT,
  },
  {
    ...demo(
      "world-taste-meadow",
      "World taste: meadow lake",
      "Characters & Worlds",
      "examples/ts/world-taste-meadow.ts",
      worldTasteMeadowScene,
      worldTasteMeadowCode,
    ),
    credit: WORLD_TASTE_CREDIT,
  },
];

export const DEMO_BY_ID: ReadonlyMap<string, DemoEntry> = new Map(DEMOS.map((d) => [d.id, d]));

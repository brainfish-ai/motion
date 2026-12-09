/**
 * VR Panorama Morph: Starting from viral-x-loop, morphing toward panoramas
 */
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "VR Pano Morph",
    description: "Morphing from viral-x-loop toward VR panoramas",
  },
  seed: 7,
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: {
    position: [0, 0, 0],
    target: [0, 0, -1],
    fov: 90,
  },
  lighting: { rig: "neon_rim", rig_intensity: 1.1 },
  environment: {
    background: { radial_gradient: { inner: "#1a0b2e", outer: "#05030a" } },
    reflections: "night",
  },
  post: {
    bloom: 1.2,
    vignette: 0.35,
    grain: 0.08,
    chromatic_aberration: 0.15,
    tone_mapping: "agx",
    msaa: 4,
  },
  textures: {
    pano_01: { src: "/panoramas/panorama_color_01.jpg", size: 4096 },
    pano_02: { src: "/panoramas/panorama_color_02.jpg", size: 4096 },
    pano_03: { src: "/panoramas/panorama_color_03.jpg", size: 4096 },
    pano_04: { src: "/panoramas/panorama_color_04.jpg", size: 4096 },
  },
  materials: {
    scene1: {
      color: "#ffffff",
      map: { texture: "pano_01" },
      unlit: true,
      double_sided: true,
    },
    scene2: {
      color: "#ffffff",
      map: { texture: "pano_02" },
      unlit: true,
      double_sided: true,
    },
    scene3: {
      color: "#ffffff",
      map: { texture: "pano_03" },
      unlit: true,
      double_sided: true,
    },
    scene4: {
      color: "#ffffff",
      map: { texture: "pano_04" },
      unlit: true,
      double_sided: true,
    },
  },
  nodes: {
    scene1: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_01.glb" } }, { material: "scene1" }),
    },
    scene2: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_02.glb" } }, { material: "scene2" }),
    },
    scene3: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_03.glb" } }, { material: "scene3" }),
    },
    scene4: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_04.glb" } }, { material: "scene4" }),
    },
  },
  state_machines: {
    panorama_switcher: {
      initial: "scene1",
      states: {
        scene1: {
          set: [
            { target: "scene1", property: "opacity", value: 1 },
            { target: "scene2", property: "opacity", value: 0 },
            { target: "scene3", property: "opacity", value: 0 },
            { target: "scene4", property: "opacity", value: 0 },
          ],
        },
        scene2: {
          set: [
            { target: "scene1", property: "opacity", value: 0 },
            { target: "scene2", property: "opacity", value: 1 },
            { target: "scene3", property: "opacity", value: 0 },
            { target: "scene4", property: "opacity", value: 0 },
          ],
        },
        scene3: {
          set: [
            { target: "scene1", property: "opacity", value: 0 },
            { target: "scene2", property: "opacity", value: 0 },
            { target: "scene3", property: "opacity", value: 1 },
            { target: "scene4", property: "opacity", value: 0 },
          ],
        },
        scene4: {
          set: [
            { target: "scene1", property: "opacity", value: 0 },
            { target: "scene2", property: "opacity", value: 0 },
            { target: "scene3", property: "opacity", value: 0 },
            { target: "scene4", property: "opacity", value: 1 },
          ],
        },
      },
      transitions: [
        { from: "scene1", to: "scene2", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene2", to: "scene3", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene3", to: "scene4", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene4", to: "scene1", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene1", to: "scene4", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene2", to: "scene1", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene3", to: "scene2", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene4", to: "scene3", trigger: { event: { name: "prev" } }, duration: 0.5 },
      ],
    },
  },
  exports: {
    x_square: {
      preset: "x_1x1",
      captions: [
        { start: 0, end: 2.5, text: "One prompt.", style: "bold_pop" },
        { start: 2.5, end: 6, text: "One TypeScript scene. Every format.", style: "bold_pop" },
      ],
    },
    x_portrait: { preset: "x_9x16", framing: "contain" },
    x_landscape: { preset: "x_16x9", framing: "cover" },
    gif: { preset: "x_gif", quality: "standard" },
    poster: { preset: "x_image", frame_time: 1.5 },
  },
});

export default scene;

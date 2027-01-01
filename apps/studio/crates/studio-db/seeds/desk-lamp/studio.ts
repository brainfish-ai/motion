import { cameraRig, keyLight, rimLight, timeline, contactShadow } from "@motion-sdk/core";
import scene from "./lamp.scene";

export const camera = cameraRig({
  name: "Camera_Hero",
  focalMm: 50,
  aperture: 2.8,
  iso: 100,
  target: [0.05, 0.22, 0],
  position: [0, 0.45, 1.9],
});

export const softbox = keyLight({
  name: "Softbox_Key",
  size: [1.2, 0.8],
  intensity: 1.0,
  kelvin: 4600,
  feather: 0.65,
});

export const rim = rimLight({
  name: "Rim_Fill_Cool",
  intensity: 0.6,
  kelvin: 6800,
});

export const floor = contactShadow({
  softness: 0.7,
  radius: 0.12,
  samples: 16,
});

export const renderSettings = {
  engine: "path",
  samplesPreview: 64,
  samplesFinal: 256,
  maxBounces: 4,
  tonemap: "agx",
  denoise: true,
  colorSpace: "display-p3",
} as const;

export const shots = timeline({ fps: 24, frames: 144 })
  .key(camera, "dolly", [
    [0, 0.0],
    [48, 0.02],
    [96, 0.01],
    [144, 0.0],
  ])
  .key("Dimmer_Dial_Knurled", "rotation.z", [
    [12, -20],
    [36, 24.5],
    [78, 80],
    [124, 24.5],
  ])
  .key(softbox, "intensity", [
    [0, 1.0],
    [59, 1.15],
    [108, 0.9],
  ]);

export const exportPresets = [
  { id: "hero-still", width: 3840, height: 2160, format: "png" },
  { id: "turntable", width: 1920, height: 1080, format: "mp4", seconds: 6 },
  { id: "web-embed", width: 1280, height: 720, format: "bundle" },
];

export const turntable = {
  axis: "y",
  seconds: 6,
  degrees: 360,
  easing: "linear",
  holdFrames: 12,
} as const;

export const verification = {
  views: ["front", "side", "top", "detail"],
  checks: {
    manifold: true,
    collisions: true,
    normals: "outward",
    maxKnurlPitchMm: 1.17,
  },
  retryLimit: 3,
  samplesPerView: 64,
} as const;

export const branchNotes = {
  main: "satin dial, no knurl, softbox centered",
  "dusk-brass-finish": "knurled brass dial, softbox pulled left",
};

export default {
  scene,
  camera,
  lights: [softbox, rim],
  floor,
  render: renderSettings,
  shots,
  exportPresets,
};

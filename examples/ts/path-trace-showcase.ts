/**
 * Macro weathered-metal, refractive glass, and volumetric light showcase
 * designed for the cross-platform GPU/CPU film path tracer and denoiser.
 *
 * Print the scene JSON:
 *   node examples/ts/path-trace-showcase.ts > /tmp/pt-showcase.json
 *
 * Render with the native path tracer and A-Trous/OIDN denoiser:
 *   motion-sdk render /tmp/pt-showcase.json --render-mode pathtrace \
 *     --pt-samples 64 --pt-bounces 8 --pt-aperture 0.04 --pt-denoise true \
 *     --pt-denoiser auto --pt-tone-mapping agx -o path-trace-showcase.png
 */
import { defineScene, mesh } from "@motion-sdk/scene";

export const pathTraceShowcaseScene = defineScene({
  canvas: { width: 960, height: 540, fps: 30 },
  seed: 42,
  environment: {
    background: {
      sky: {
        zenith: "#071022",
        horizon: "#3a4966",
        ground: "#0c0a09",
        haze: 0.45,
        sun: {
          azimuth: 38,
          elevation: 13,
          color: "#ffb870",
          size: 2.8,
          glow: 0.9,
          intensity: 4.5,
        },
      },
    },
    fog: {
      color: "#8fa0bd",
      density: 0.022,
      height: 0.0,
      height_falloff: 3.4,
      anisotropy: 0.78,
    },
  },
  lighting: {
    rig: "dramatic_noir",
    rig_intensity: 0.35,
    lights: {
      key_warm: {
        directional: {
          color: "#ffc07a",
          intensity: 1.65,
          direction: [-0.62, -0.28, -0.73],
          cast_shadows: true,
        },
      },
      rim_cool: {
        spot: {
          color: "#5fa2ff",
          intensity: 4.2,
          position: [3.2, 2.7, -2.3],
          target: [0, 0.78, 0],
          angle: 28,
          penumbra: 0.45,
          cast_shadows: true,
        },
      },
      core_glow: {
        point: {
          color: "#ff8c2e",
          intensity: 2.4,
          position: [0.0, 0.96, 0.12],
          range: 4.5,
        },
      },
    },
  },
  camera: {
    position: [0.0, 1.48, 4.55],
    target: [0.0, 0.76, -0.1],
    fov: 37,
  },
  materials: {
    weathered_floor: {
      preset: "weathered_paint",
      color: "#222428",
      roughness: 0.56,
      metalness: 0.22,
    },
    brushed_brass: {
      preset: "brushed_metal",
      color: "#d49a4c",
      metalness: 1.0,
      roughness: 0.22,
    },
    brushed_steel: {
      preset: "brushed_metal",
      color: "#6f7782",
      metalness: 1.0,
      roughness: 0.28,
    },
    optical_glass: {
      preset: "glass",
      color: "#8cd9ff",
      transmission: 1.0,
      ior: 1.52,
      roughness: 0.02,
    },
    amber_glass: {
      preset: "glass",
      color: "#ffae5c",
      transmission: 0.96,
      ior: 1.56,
      roughness: 0.04,
    },
    ceramic_pillar: {
      preset: "ceramic",
      color: "#b8b5b0",
      roughness: 0.26,
      clearcoat: 0.85,
      clearcoat_roughness: 0.06,
    },
    ember_core: {
      preset: "neon",
      color: "#ff7e24",
      emissive: "#ff7e24",
      emissive_intensity: 6.0,
    },
  },
  nodes: {
    ground: {
      transform: { position: [0, -0.05, 0] },
      mesh: mesh({ box: { size: [28, 0.1, 28] } }, { material: "weathered_floor" }),
    },
    plinth_center: {
      transform: { position: [0, 0.14, 0] },
      mesh: mesh({ cylinder: { radius: 1.42, height: 0.28, segments: 64 } }, { material: "brushed_steel" }),
    },
    glass_orb: {
      transform: { position: [0.0, 0.96, 0.12] },
      mesh: mesh({ sphere: { radius: 0.68, segments: 48 } }, { material: "optical_glass" }),
    },
    inner_core: {
      transform: { position: [0.0, 0.96, 0.12] },
      mesh: mesh({ sphere: { radius: 0.22, segments: 24 } }, { material: "ember_core" }),
    },
    brass_ring: {
      transform: { position: [-1.12, 0.44, -0.08], rotation: [0.0, 0.45, 0.0] },
      mesh: mesh({ torus: { radius: 0.52, tube: 0.15 } }, { material: "brushed_brass" }),
    },
    amber_lens: {
      transform: { position: [1.05, 0.72, 0.36] },
      mesh: mesh({ sphere: { radius: 0.44, segments: 40 } }, { material: "amber_glass" }),
    },
    pillar_back_left: {
      transform: { position: [-2.15, 1.35, -2.1] },
      mesh: mesh({ cylinder: { radius: 0.36, height: 2.7, segments: 48 } }, { material: "brushed_steel" }),
    },
    pillar_back_right: {
      transform: { position: [2.05, 1.55, -2.35] },
      mesh: mesh({ cylinder: { radius: 0.42, height: 3.1, segments: 48 } }, { material: "ceramic_pillar" }),
    },
    arch_slit: {
      transform: { position: [0.0, 2.75, -2.2] },
      mesh: mesh({ box: { size: [5.6, 0.32, 0.55] } }, { material: "brushed_brass" }),
    },
  },
});

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(JSON.stringify(pathTraceShowcaseScene, null, 2) + "\n");
}

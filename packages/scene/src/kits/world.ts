import type { Color, Fog, Light, Material, Vec3 } from "../generated.ts";

/** One of the twenty world-taste art directions: sun, sky fill, fog and exposure. */
export interface ArtDirection {
  id: string;
  title: string;
  /** Sun elevation in degrees (0 = horizon, 90 = zenith). */
  elevation: number;
  sun: Color;
  intensity: number;
  fill: { sky: Color; ground: Color; intensity: number };
  fog: { color: Color; density: number };
  exposure: number;
  palette: string;
  signature: string;
}

const d = (
  id: string,
  title: string,
  elevation: number,
  sun: Color,
  intensity: number,
  sky: Color,
  ground: Color,
  fill: number,
  fog: Color,
  density: number,
  exposure: number,
  palette: string,
  signature: string,
): ArtDirection => ({
  id,
  title,
  elevation,
  sun,
  intensity,
  fill: { sky, ground, intensity: fill },
  fog: { color: fog, density },
  exposure,
  palette,
  signature,
});

/**
 * Sun, hemisphere fill, fog and exposure for twenty looks. Starting numbers from
 * [world-taste](https://github.com/StarKnightt/world-taste) (MIT, Prasenjit Nayak).
 */
export const ART: Record<string, ArtDirection> = {
  goldenHourCoast: d(
    "golden-hour-coast",
    "Golden hour coast",
    6,
    "#ffbf7a",
    3.2,
    "#a9c4e8",
    "#5a4636",
    0.5,
    "#e6b98f",
    0.006,
    0.85,
    "amber, teal water, cream sand, dark wet rock",
    "a path of sun glint on the water leading to the camera",
  ),
  toonCountryside: d(
    "toon-countryside",
    "Toon countryside afternoon",
    35,
    "#fff1d6",
    2.6,
    "#9cc9ff",
    "#6b7d3a",
    0.7,
    "#cfe3f5",
    0.004,
    0.95,
    "saturated grass greens, sky blue, white cumulus, red roofs",
    "big stacked cumulus clouds",
  ),
  mistyPineValley: d(
    "misty-pine-valley",
    "Misty pine valley at sunrise",
    4,
    "#ffd2a1",
    2.2,
    "#b8c9d9",
    "#3a4436",
    0.6,
    "#c9d3d8",
    0.018,
    0.9,
    "blue-green pines, grey mist, pale gold rim light",
    "fog layers between ridges",
  ),
  desertSunset: d(
    "desert-sunset",
    "Desert sunset",
    3,
    "#ff9a55",
    3.5,
    "#8f8bc9",
    "#7a4a2e",
    0.45,
    "#d79a74",
    0.005,
    0.85,
    "rust rock, purple shadows, gold sand",
    "long shadows across dunes",
  ),
  neonNight: d(
    "neon-night",
    "Neon night street (after rain)",
    90,
    "#7f94c9",
    0.3,
    "#1b2140",
    "#120d14",
    0.25,
    "#2a2440",
    0.02,
    1.1,
    "magenta, cyan, warm sodium orange, near black",
    "wet asphalt reflecting every sign",
  ),
  tropicalNoon: d(
    "tropical-noon",
    "Tropical island noon",
    70,
    "#fff6e3",
    3.6,
    "#8ec5ff",
    "#d9c9a3",
    0.6,
    "#cde6f5",
    0.002,
    0.8,
    "turquoise shallows, deep blue drop-off, white sand, palm green",
    "clear shallow water with sand through it",
  ),
  festivalDusk: d(
    "festival-dusk",
    "Summer festival at dusk",
    -2,
    "#ff9a6b",
    0.8,
    "#4c5c9c",
    "#3a2a2a",
    0.5,
    "#5a5070",
    0.01,
    1.05,
    "warm lantern orange, deep blue sky, red and white stalls",
    "strings of lanterns against a blue-hour sky",
  ),
  jungleTrail: d(
    "jungle-trail",
    "Jungle trail",
    55,
    "#fff0c8",
    2.8,
    "#a7c49a",
    "#2f2a1d",
    0.55,
    "#9fb38f",
    0.02,
    0.9,
    "many greens, brown mud",
    "dappled light patches on the path",
  ),
  mountainValleyRide: d(
    "mountain-valley-ride",
    "Mountain valley ride (late afternoon)",
    18,
    "#ffd9a3",
    3.0,
    "#a3c3e6",
    "#6b5a3a",
    0.55,
    "#b9cde0",
    0.004,
    0.9,
    "gold grass, dark pine, snow peaks fading blue",
    "wind waves rolling across tall grass",
  ),
  quietRoadsideDawn: d(
    "quiet-roadside-dawn",
    "Quiet roadside at dawn",
    2,
    "#ffc8a8",
    1.8,
    "#c4c9e0",
    "#4a4744",
    0.6,
    "#d8cdd0",
    0.009,
    0.95,
    "soft pink sky, concrete grey, one warm light",
    "one warm practical light in a cool scene",
  ),
  snowyVillage: d(
    "snowy-village",
    "Snowy village morning",
    12,
    "#ffe2c4",
    2.6,
    "#b7cdf0",
    "#d7dfea",
    0.7,
    "#dfe6f0",
    0.008,
    0.75,
    "blue shadows on white snow, warm windows, dark timber",
    "blue shadows on snow",
  ),
  autumnForest: d(
    "autumn-forest",
    "Autumn forest",
    25,
    "#ffd59a",
    2.8,
    "#b5c8dc",
    "#5a3b22",
    0.55,
    "#d6b98f",
    0.01,
    0.9,
    "orange, red, yellow leaves; some green left",
    "backlit leaves glowing",
  ),
  rainyCity: d(
    "rainy-city",
    "Rainy city afternoon",
    90,
    "#d8dde6",
    1.2,
    "#aab4c3",
    "#3d3f45",
    0.9,
    "#9aa3b0",
    0.012,
    1.0,
    "wet greys, one accent color, reflections",
    "puddles reflecting buildings",
  ),
  cliffsideTown: d(
    "cliffside-town",
    "Sunlit cliffside town",
    40,
    "#fff1dc",
    3.4,
    "#7fb3ef",
    "#e2d2b8",
    0.6,
    "#cfe2f2",
    0.002,
    0.8,
    "white walls, blue doors, terracotta, deep sea blue",
    "bright bounced light inside shadows of white walls",
  ),
  lakesideCabin: d(
    "lakeside-cabin",
    "Lakeside cabin evening",
    5,
    "#ffb27a",
    2.4,
    "#8fa7cf",
    "#3a3328",
    0.5,
    "#c7a98e",
    0.006,
    0.9,
    "mirror-still lake, dark pines, warm cabin window",
    "a perfect reflection of trees and sky",
  ),
  savannaGrass: d(
    "savanna-grass",
    "Savanna golden grass",
    10,
    "#ffc77d",
    3.2,
    "#c9b9a0",
    "#7a5a2e",
    0.5,
    "#e0bf8c",
    0.006,
    0.85,
    "gold grass, acacia silhouettes, dusty orange sky",
    "a single acacia silhouette against a huge low sun",
  ),
  blackSandBeach: d(
    "black-sand-beach",
    "Volcanic black-sand beach",
    15,
    "#ffe0c2",
    2.0,
    "#a7b2bf",
    "#2b2a2a",
    0.7,
    "#b8c0c8",
    0.01,
    1.0,
    "black sand, white foam, grey-blue sea, moss green cliffs",
    "bright white foam lines on black sand",
  ),
  blueHourStreet: d(
    "blue-hour-street",
    "Old Japanese street at blue hour",
    -4,
    "#9fb0e6",
    0.4,
    "#3c4f8c",
    "#2a2420",
    0.5,
    "#4a5070",
    0.012,
    1.05,
    "deep blue, warm paper lanterns, dark wood",
    "warm windows against a deep blue sky",
  ),
  wildflowerMeadow: d(
    "wildflower-meadow",
    "Wildflower meadow, spring noon",
    60,
    "#fffaf0",
    3.0,
    "#9ccbff",
    "#6a8a3a",
    0.7,
    "#d6e8f5",
    0.003,
    0.85,
    "fresh green, scattered yellow, purple and white flowers",
    "flowers in clumps and drifts",
  ),
  canyonRiver: d(
    "canyon-river",
    "Canyon river, morning",
    30,
    "#ffe1b5",
    3.0,
    "#9fc0e4",
    "#8a5a3a",
    0.65,
    "#d2b9a0",
    0.004,
    0.85,
    "orange lit wall, purple-blue shaded wall, green river",
    "bounced orange light from the lit wall into the shade",
  ),
};

/** Direction a directional light shines along so its source sits at `elevation`/`azimuth`. Azimuth 0 is +Z, toward +X. */
export function sunDirection(elevationDeg: number, azimuthDeg = 0): Vec3 {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const ce = Math.cos(el);
  return [-Math.sin(az) * ce, -Math.sin(el), -Math.cos(az) * ce];
}

export interface ArtLights {
  lights: Record<string, Light>;
  fog: Fog;
  exposure: number;
  sky: { zenith: Color; horizon: Color; sun: { elevation: number; azimuth: number; color: Color } };
}

/** Sun + hemisphere fill + fog from an {@link ArtDirection}. */
export function artLights(dir: ArtDirection, azimuthDeg = 0): ArtLights {
  return {
    lights: {
      sun: {
        directional: {
          color: dir.sun,
          intensity: dir.intensity,
          direction: sunDirection(dir.elevation, azimuthDeg),
          cast_shadows: true,
        },
      },
      fill: {
        hemisphere: {
          sky: dir.fill.sky,
          ground: dir.fill.ground,
          intensity: dir.fill.intensity,
        },
      },
    },
    fog: { color: dir.fog.color, density: dir.fog.density },
    exposure: dir.exposure,
    sky: {
      zenith: dir.fill.sky,
      horizon: dir.fog.color,
      sun: { elevation: dir.elevation, azimuth: azimuthDeg, color: dir.sun },
    },
  };
}

/** Ground, water and foliage colours that sit under a given art direction. */
export function landMaterials(dir: ArtDirection): Record<string, Material> {
  return {
    soil: { color: dir.fill.ground, roughness: 0.94 },
    water: {
      // world-taste deep body + soft shore bed; low roughness for a sun path.
      color: "#1b2a2a",
      roughness: 0.05,
      water: { waves: 0.09, scale: 9, speed: 0.55, reflect: 1 },
    },
  };
}

/**
 * Valley colour grade (ACES after): slight desat, gentle contrast, cool shadow lift / warm
 * highlight gain approximated via split toning. Numbers from world-taste.
 */
export function valleyGrade(dir: ArtDirection = ART.mountainValleyRide) {
  return {
    saturation: 0.98,
    contrast: 1.04,
    temperature: 0.02,
    tint: 0.0,
    shadows: dir.fill.sky,
    highlights: dir.sun,
    split: 0.04,
  };
}

/**
 * Golden-hour countryside look (sun elev 8.6°, warm sun `#ffba72`, hemi fill, aerial + valley
 * mist, 0 EV). Locked to world-taste TIME = 0.12.
 */
export function goldenHourValley(overrides: Partial<ArtDirection> = {}): ArtDirection {
  return {
    ...ART.mountainValleyRide,
    elevation: 8.6,
    sun: "#ffba72",
    intensity: 5.2,
    fill: { sky: "#a4b2d2", ground: "#8c6843", intensity: 0.96 },
    // fogAway (#b3a7a9); sky horizon carries fogSun (#eaaf7c) for sunward mix.
    fog: { color: "#b3a7a9", density: 0.0002 },
    // Motion post.exposure is in EV stops (2^0 = 1.0 linear, matching three.js exposure 1.0).
    exposure: 0.0,
    ...overrides,
  };
}

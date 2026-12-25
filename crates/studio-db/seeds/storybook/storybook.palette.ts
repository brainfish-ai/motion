// The painted world of The Lantern Court. Edit a bound colour or finish and the scene follows.
import { swatch, naturalStone, oiledWood, stillWater, brushedMetal } from "@motion-sdk/scene";

export const parchment = swatch({
  albedo: "#f4ebd9",
  roughness: 0.94,
});

export const bookLeather = swatch({
  albedo: "#4a2c1f",
  roughness: 0.56,
});

export const oak = oiledWood({
  albedo: "#8a5a34",
  roughness: 0.52,
});

export const sandstone = naturalStone({
  albedo: "#c9b89c",
  roughness: 0.84,
});

export const weatheredStone = naturalStone({
  albedo: "#a8967c",
  roughness: 0.88,
});

export const slateRoof = naturalStone({
  albedo: "#3e506b",
  roughness: 0.62,
});

export const terracotta = swatch({
  albedo: "#b0603c",
  roughness: 0.7,
});

export const wroughtIron = brushedMetal({
  albedo: "#2b2623",
  roughness: 0.5,
});

export const lanternBrass = brushedMetal({
  albedo: "#b08a4e",
  roughness: 0.34,
});

export const cypress = swatch({
  albedo: "#2a4538",
  roughness: 0.82,
});

export const ivy = swatch({
  albedo: "#3c5a3f",
  roughness: 0.74,
});

export const fountainWater = stillWater({
  albedo: "#2f4f66",
  roughness: 0.08,
});

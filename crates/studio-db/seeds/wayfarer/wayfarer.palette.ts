// The automaton's finishes and the ground it crosses. Edit a bound colour or roughness and
// the scene follows.
import { swatch, brushedMetal, anodizedMetal, vulcanizedRubber, naturalStone, stillWater } from "@motion-sdk/scene";

export const brass = brushedMetal({
  albedo: "#b98b48",
  roughness: 0.32,
});

export const polishedBrass = brushedMetal({
  albedo: "#d6a75c",
  roughness: 0.18,
});

export const ceramic = swatch({
  albedo: "#e9e5dc",
  roughness: 0.3,
});

export const gunmetal = anodizedMetal({
  albedo: "#4b5058",
  roughness: 0.36,
});

export const rubber = vulcanizedRubber({
  albedo: "#1a191e",
  roughness: 0.82,
});

export const bronzeGold = brushedMetal({
  albedo: "#9d7139",
  roughness: 0.3,
});

export const sandstone = naturalStone({
  albedo: "#ba794a",
  roughness: 0.88,
});

export const duneSand = swatch({
  albedo: "#d49c55",
  roughness: 0.92,
});

export const basalt = naturalStone({
  albedo: "#303138",
  roughness: 0.78,
});

export const sea = stillWater({
  albedo: "#27b3ac",
  roughness: 0.06,
});

declare module "virtual:game" {
  const definition: import("@motion-sdk/game").GameDefinition;
  export default definition;
}

declare module "virtual:game-scene" {
  const scene: string;
  export const title: string;
  export default scene;
}

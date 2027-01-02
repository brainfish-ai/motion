/**
 * @motion-sdk/game: the parts every small game needs, on top of Motion SDK.
 * Everything here runs without a DOM; `@motion-sdk/game/dom` draws the HUD and
 * collects input, and `@motion-sdk/game/runtime` runs a game in a page.
 *
 * ```ts
 * import { defineGame } from "@motion-sdk/game";
 * export default defineGame({
 *   title: "Keepie uppie",
 *   actions: { buttons: { kick: { keys: ["Space"], label: "Kick" } }, axes: {} },
 *   nodes: ["ball"],
 *   create: ({ physics }) => {
 *     const world = physics.createWorld();
 *     // ...
 *   },
 * });
 * ```
 */
export * from "./camera.ts";
export * from "./game.ts";
export * from "./hud.ts";
export * from "./input.ts";
export * from "./loop.ts";
export * from "./machine.ts";
export * from "./math.ts";
export * from "./playtest.ts";

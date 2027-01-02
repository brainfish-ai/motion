import { defineGame } from "@motion-sdk/game";

export default defineGame({
  title: "Domino Puzzler",
  actions: { buttons: {}, axes: {} },
  nodes: [],
  create: () => ({
    update: () => {},
    render: () => ({ position: [0, 6, 12], target: [0, 0, 0], fov: 40 }),
    hud: () => [],
    drainEvents: () => [],
    inspect: () => ({}),
  }),
});

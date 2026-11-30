# Motion City

An original top-down open-city game in the spirit of the late-90s overhead
crime-caper classics, built as a flagship demo for Motion SDK. Original
name, city, art and audio; no third-party game assets.

```sh
npm run build:wasm            # once: the engine bundles
npm run dev:game              # http://localhost:5174
```

Controls: <kbd>WASD</kbd>/arrows move and drive, <kbd>E</kbd>/<kbd>Enter</kbd>
get in or out, <kbd>Space</kbd> handbrake (drift), <kbd>Shift</kbd> sprint.
Gamepads work too (stick or triggers, <kbd>Y</kbd>/<kbd>B</kbd> enter, <kbd>A</kbd> handbrake).

URL flags: `?seed=7` another city, `?demo=m1` play a scripted route,
`?notitle` skip the title card, `?backend=webgl2` force the fallback.

## How it is built

- **Rendering is Motion SDK.** `src/scene.ts` turns the generated city into
  one scene document: about 4,500 nodes, every mesh a unit box or sphere
  scaled per node, so the whole city draws in a handful of instanced calls.
  Cars, people, skid marks and effects are pools of rigs placed off-screen.
- **The game moves rigs with runtime overrides**, not patches:
  `player.setTransforms` writes `[node, position, rotation, scale]` records
  into shared wasm memory once per frame and `player.setCamera` places the
  camera. Patches stay for changing the scene itself.
- **Game logic is TypeScript** (`src/game.ts`, `src/physics.ts`). The rules
  change far more often than the engine, iterate fastest in TS with Vite's
  hot reload, and the per-tick work (a few dozen cars and people) is tiny
  next to rendering. Running the same code in Node is what makes native
  replays possible (below). If the simulation outgrows TS, it can move to a
  `motion-sdk-game` crate behind the same override interface.
- **Deterministic.** A fixed 60 Hz step, a seeded PRNG for the city and every
  AI decision, and input sampled per tick: the same seed and input log
  replay the same run.

## Captures

`tools/replay.ts` runs a scripted route (`src/routes.ts`) through the
simulation in Node and records every rig and the camera as timeline
keyframes, producing a normal Motion SDK scene. The CLI renders it natively:

```sh
npm run replay -w @motion-sdk/city-game -- m1 21 /tmp/m1.json
motion-sdk render /tmp/m1.json --export capture -o m1.mp4
```

`e2e/capture.ts` records the browser build frame by frame instead (with the
HTML HUD), which is exact but slow on software GPUs.

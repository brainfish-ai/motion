// Diagrams for the Learn articles (/docs/learn/*), as data: the page draws
// them as theme-aware SVG (components/learn.tsx) and the Markdown/llms.txt
// output uses `text`. Boxes are [x, y, w, h]; arrows are point lists.

/** @typedef {{ x: number, y: number, w: number, h: number, title: string, lines?: string[], strong?: boolean, mono?: boolean }} DiagramBox */
/** @typedef {{ points: [number, number][], label?: string, at?: [number, number], dashed?: boolean, anchor?: "start" | "middle" | "end" }} DiagramArrow */
/** @typedef {{ width: number, height: number, alt: string, text: string, boxes: DiagramBox[], arrows: DiagramArrow[], notes?: { x: number, y: number, text: string, anchor?: string }[] }} Diagram */

/** @type {Record<string, Diagram>} */
export const diagrams = {
  "agent-loop": {
    width: 960, height: 330,
    alt: "The agent loop: a brief goes to the agent, which writes typed TypeScript. tsc and validate return errors with a JSON Pointer path and a fix. The checked scene renders a still at a chosen time, the agent looks at it and edits the scene, and only then exports MP4 or GIF.",
    text: [
      "brief -> agent -> typed TypeScript (@motion-sdk/scene)",
      "                    -> tsc --noEmit        (type errors: wrong field, wrong preset)   -> back to the agent",
      "                    -> motion-sdk validate (issues with a JSON Pointer path + fix)    -> back to the agent",
      "                    -> motion-sdk render -t 2.4 -o still.png -> the agent looks at the frame -> edits",
      "                    -> motion-sdk render --preset x_16x9 (only once the still is right)",
    ].join("\n"),
    boxes: [
      { x: 16, y: 40, w: 130, h: 70, title: "Brief", lines: ["what should move"] },
      { x: 186, y: 30, w: 190, h: 90, title: "Agent", lines: ["Claude, Codex, Cursor", "writes the scene"] },
      { x: 416, y: 30, w: 200, h: 90, title: "scene.ts", lines: ["@motion-sdk/scene", "defineScene, track, key"], strong: true, mono: true },
      { x: 656, y: 30, w: 288, h: 90, title: "Checks", lines: ["tsc --noEmit", "motion-sdk validate --final"] },
      { x: 656, y: 200, w: 288, h: 90, title: "Render a still", lines: ["motion-sdk render -t 2.4", "same frame every run"] },
      { x: 300, y: 200, w: 250, h: 90, title: "Export", lines: ["MP4, GIF, PNG sequence", "after the still looks right"] },
    ],
    arrows: [
      { points: [[146, 75], [186, 75]] },
      { points: [[376, 75], [416, 75]] },
      { points: [[616, 75], [656, 75]] },
      { points: [[800, 120], [800, 200]], label: "passes", at: [808, 164], anchor: "start" },
      { points: [[700, 30], [700, 12], [281, 12], [281, 30]], dashed: true, label: "errors with a path and a fix", at: [490, 8] },
      { points: [[700, 290], [700, 312], [240, 312], [240, 120]], dashed: true, label: "the agent looks at the frame and edits", at: [470, 326] },
      { points: [[656, 245], [550, 245]], label: "approved", at: [603, 237] },
    ],
  },
  "typed-vs-raw": {
    width: 960, height: 300,
    alt: "Two ways an agent makes 3D. Top: it writes a whole three.js program; mistakes such as a removed API or a misspelled property surface at runtime as a black or wrong frame, and only if something looks. Bottom: it writes a typed scene; tsc and the engine's validator reject mistakes with a path and a fix before anything renders, and the engine owns the render loop.",
    text: [
      "Program path:  agent -> three.js program (renderer, loop, loaders, materials) -> browser -> black/wrong frame? (found only by looking)",
      "Scene path:    agent -> typed scene (what, not how) -> tsc + validate (path + fix) -> engine renders (owns loop, time, seed)",
    ].join("\n"),
    boxes: [
      { x: 16, y: 30, w: 140, h: 80, title: "Agent", lines: ["writes code"] },
      { x: 196, y: 30, w: 250, h: 80, title: "three.js program", lines: ["renderer, loop, loaders,", "materials, resize, post"], mono: false },
      { x: 486, y: 30, w: 190, h: 80, title: "Browser", lines: ["runs it in real time"] },
      { x: 716, y: 30, w: 228, h: 80, title: "Black or wrong frame?", lines: ["found only by looking"] },
      { x: 16, y: 180, w: 140, h: 80, title: "Agent", lines: ["writes data"] },
      { x: 196, y: 180, w: 250, h: 80, title: "Typed scene", lines: ["what is there, how it moves", "@motion-sdk/scene"], strong: true },
      { x: 486, y: 180, w: 190, h: 80, title: "tsc + validate", lines: ["path + suggested fix"] },
      { x: 716, y: 180, w: 228, h: 80, title: "Engine renders", lines: ["owns the loop, time, seed"], strong: true },
    ],
    arrows: [
      { points: [[156, 70], [196, 70]] },
      { points: [[446, 70], [486, 70]] },
      { points: [[676, 70], [716, 70]] },
      { points: [[156, 220], [196, 220]] },
      { points: [[446, 220], [486, 220]] },
      { points: [[676, 220], [716, 220]] },
      { points: [[580, 260], [580, 288], [320, 288], [320, 260]], dashed: true, label: "rejected before any frame", at: [450, 284] },
    ],
  },
  "headless-ci": {
    width: 960, height: 300,
    alt: "Headless video in CI: a push starts a Linux runner with Mesa lavapipe (a software Vulkan driver). The motion-sdk CLI evaluates the scene at t = start + i / fps for every frame, renders it with the same wgpu renderer as the browser, checks the loop seam, and encodes MP4 with OpenH264 or GIF. The files are uploaded as build artifacts. No browser, no screen capture, no GPU.",
    text: [
      "git push -> CI runner (ubuntu + mesa-vulkan-drivers = lavapipe, no GPU)",
      "  -> motion-sdk render scene.json --preset x_16x9",
      "       for frame i: t = start + i / fps -> evaluate scene at t -> wgpu render -> RGBA",
      "       loop check (last frame -> first frame) -> encode (OpenH264 MP4 | GIF | PNG sequence)",
      "  -> upload artifact",
    ].join("\n"),
    boxes: [
      { x: 16, y: 40, w: 150, h: 80, title: "git push", lines: ["scene.ts changed"] },
      { x: 206, y: 30, w: 230, h: 100, title: "CI runner", lines: ["ubuntu-latest", "mesa lavapipe (CPU Vulkan)", "no GPU, no browser"] },
      { x: 476, y: 30, w: 468, h: 100, title: "motion-sdk render --preset", lines: ["for frame i: t = start + i / fps", "evaluate scene at t, then one wgpu draw"], strong: true, mono: true },
      { x: 476, y: 190, w: 220, h: 80, title: "Loop check", lines: ["last frame vs first", "--require-seamless"] },
      { x: 724, y: 190, w: 220, h: 80, title: "Encode", lines: ["OpenH264 MP4, GIF,", "PNG sequence"] },
      { x: 206, y: 190, w: 230, h: 80, title: "Artifact", lines: ["the same video", "on every run"] },
    ],
    arrows: [
      { points: [[166, 80], [206, 80]] },
      { points: [[436, 80], [476, 80]] },
      { points: [[586, 130], [586, 190]] },
      { points: [[696, 230], [724, 230]] },
      { points: [[834, 270], [834, 290], [321, 290], [321, 270]] },
    ],
  },
  "blender-pipeline": {
    width: 960, height: 280,
    alt: "Blender to Motion SDK: an agent writes a Blender Python (bpy) script that models named parts and exports one glTF file. A Motion SDK scene in TypeScript loads each part by name, gives it a material, and adds lights, camera, particles and a timeline. The same scene plays in the browser or renders to video headless.",
    text: [
      "agent -> mug.py (bpy: model Mug, Handle, Coffee, Saucer) -> blender --background -> mug.glb (glTF, Y up, named parts)",
      "agent -> blender-mug.ts (@motion-sdk/scene): one node per part { model: { src: 'mug.glb', mesh: 'Handle' } }, materials, camera, timeline",
      "       -> motion-sdk render (still / MP4)  |  @motion-sdk/core player (WebGPU / WebGL2)",
    ].join("\n"),
    boxes: [
      { x: 16, y: 30, w: 150, h: 80, title: "Agent", lines: ["writes both files"] },
      { x: 206, y: 30, w: 210, h: 80, title: "mug.py", lines: ["Blender Python (bpy)", "models named parts"], mono: true },
      { x: 456, y: 30, w: 210, h: 80, title: "mug.glb", lines: ["glTF 2.0, Y up", "Mug, Handle, Coffee, Saucer"], mono: true },
      { x: 706, y: 30, w: 238, h: 80, title: "blender-mug.ts", lines: ["a node per part, materials,", "camera, steam, timeline"], strong: true, mono: true },
      { x: 456, y: 180, w: 220, h: 80, title: "Browser player", lines: ["@motion-sdk/core", "WebGPU, WebGL2"] },
      { x: 724, y: 180, w: 220, h: 80, title: "motion-sdk render", lines: ["PNG still, MP4, GIF", "headless"], mono: true },
    ],
    arrows: [
      { points: [[166, 70], [206, 70]] },
      { points: [[416, 70], [456, 70]], label: "export", at: [436, 62] },
      { points: [[666, 70], [706, 70]], label: "src", at: [686, 62] },
      { points: [[834, 110], [834, 180]] },
      { points: [[760, 110], [760, 140], [566, 140], [566, 180]] },
    ],
  },
  mcp: {
    width: 960, height: 320,
    alt: "Motion SDK over MCP: Claude, Cursor, ChatGPT or another MCP client talks to either the remote server at motionsdk.dev/mcp (GitHub sign-in; docs, examples, schema, validate_scene and typecheck_scene, never runs code) or the local stdio server, which adds build_scene, render_still and render_video using the motion-sdk CLI on your machine. The rendered PNG comes back to the model so it can look at its own frame.",
    text: [
      "MCP client (Claude Desktop / Claude Code / Cursor / ChatGPT)",
      "  -> remote: https://motionsdk.dev/mcp (Streamable HTTP, GitHub OAuth)",
      "       search_docs, read_doc, list_examples, get_example, get_schema, validate_scene, typecheck_scene  (read-only, runs nothing)",
      "  -> local: node packages/mcp/dist/cli.js (stdio)",
      "       everything above + build_scene, render_still, render_video  -> motion-sdk CLI -> PNG back to the model",
    ].join("\n"),
    boxes: [
      { x: 16, y: 110, w: 190, h: 100, title: "MCP client", lines: ["Claude, Cursor,", "ChatGPT, Codex"] },
      { x: 266, y: 20, w: 420, h: 110, title: "Remote: motionsdk.dev/mcp", lines: ["GitHub sign-in, read-only", "search_docs, read_doc, get_schema", "validate_scene, typecheck_scene"] },
      { x: 266, y: 190, w: 420, h: 110, title: "Local: stdio", lines: ["all of the above, plus", "build_scene, render_still, render_video"], strong: true },
      { x: 736, y: 190, w: 208, h: 110, title: "motion-sdk CLI", lines: ["renders headless", "PNG back to the model"], mono: true },
    ],
    arrows: [
      { points: [[206, 140], [236, 140], [236, 75], [266, 75]] },
      { points: [[206, 180], [236, 180], [236, 245], [266, 245]] },
      { points: [[686, 245], [736, 245]] },
      { points: [[840, 300], [840, 314], [111, 314], [111, 210]], dashed: true, label: "the frame, as an image the model can see", at: [480, 306] },
    ],
  },
  determinism: {
    width: 960, height: 300,
    alt: "Two ways to get frame N. A real-time loop adds each frame's delta time to the state, so frame N depends on how fast frames 0 to N-1 ran and on unseeded randomness. Motion SDK evaluates the scene as a pure function of the document, the seed and t = N / fps, so any frame can be rendered alone, in any order, and comes out the same.",
    text: [
      "Real-time loop:  state(N) = state(N-1) + dt(N)   (dt from the wall clock; Math.random(); frame N depends on frames 0..N-1)",
      "Motion SDK:      frame(N) = render(evaluate(scene, seed, t = N / fps))   (pure; any frame alone, any order, any machine speed)",
    ].join("\n"),
    boxes: [
      { x: 16, y: 30, w: 180, h: 80, title: "frame N-1", lines: ["state so far"] },
      { x: 246, y: 30, w: 200, h: 80, title: "+ dt from clock", lines: ["+ Math.random()"] },
      { x: 496, y: 30, w: 180, h: 80, title: "frame N", lines: ["depends on history"] },
      { x: 726, y: 30, w: 218, h: 80, title: "Different per run", lines: ["timing, load, GPU"] },
      { x: 16, y: 180, w: 180, h: 90, title: "scene + seed", lines: ["the document"], mono: true },
      { x: 246, y: 180, w: 200, h: 90, title: "t = N / fps", lines: ["an input, not a clock"], mono: true },
      { x: 496, y: 180, w: 180, h: 90, title: "evaluate(t)", lines: ["closed-form motion,", "baked physics"], strong: true, mono: true },
      { x: 726, y: 180, w: 218, h: 90, title: "frame N", lines: ["same bytes on the", "same machine + driver"], strong: true },
    ],
    arrows: [
      { points: [[196, 70], [246, 70]] },
      { points: [[446, 70], [496, 70]] },
      { points: [[676, 70], [726, 70]] },
      { points: [[196, 225], [246, 225]] },
      { points: [[446, 225], [496, 225]] },
      { points: [[676, 225], [726, 225]] },
    ],
  },
  "one-renderer": {
    width: 960, height: 340,
    alt: "One renderer, many targets: motion-sdk-core evaluates the scene and motion-sdk-render draws it with wgpu. Compiled to WebAssembly it runs in the browser on WebGPU, or on WebGL2 through wgpu's GL backend in a separate fallback bundle. Compiled natively it runs on Vulkan, Metal or DirectX 12, or on Mesa lavapipe in CI, and motion-sdk-export turns frames into MP4, GIF or PNG.",
    text: [
      "scene JSON -> motion-sdk-spec (types, schema, validation) -> motion-sdk-core (evaluate at t) -> motion-sdk-render (wgpu, WGSL)",
      "  wasm32 (wasm-bindgen) -> @motion-sdk/core: WebGPU bundle | WebGL2 bundle (wgpu GL backend, loaded only without WebGPU)",
      "  native -> Vulkan | Metal | DX12 | lavapipe (CPU)  -> motion-sdk-export -> MP4 (OpenH264) | GIF | PNG",
    ].join("\n"),
    boxes: [
      { x: 16, y: 20, w: 200, h: 80, title: "motion-sdk-spec", lines: ["types, schema, validator"], mono: true },
      { x: 256, y: 20, w: 200, h: 80, title: "motion-sdk-core", lines: ["evaluate the scene at t"], mono: true },
      { x: 496, y: 20, w: 448, h: 80, title: "motion-sdk-render", lines: ["one wgpu renderer, WGSL shaders"], strong: true, mono: true },
      { x: 496, y: 160, w: 190, h: 70, title: "WebGPU", lines: ["browser, default"] },
      { x: 754, y: 160, w: 190, h: 70, title: "WebGL2", lines: ["wgpu GL backend, fallback"] },
      { x: 496, y: 256, w: 448, h: 70, title: "Native: Vulkan, Metal, DX12", lines: ["or lavapipe, a CPU Vulkan driver, in CI"], strong: true },
      { x: 16, y: 180, w: 200, h: 120, title: "Outputs", lines: ["@motion-sdk/core player", "motion-sdk CLI", "MP4, GIF, PNG"] },
    ],
    arrows: [
      { points: [[216, 60], [256, 60]] },
      { points: [[456, 60], [496, 60]] },
      { points: [[600, 100], [600, 160]], label: "wasm32", at: [608, 136], anchor: "start" },
      { points: [[840, 100], [840, 160]], label: "wasm32", at: [848, 136], anchor: "start" },
      { points: [[720, 100], [720, 256]], label: "native", at: [730, 246], anchor: "start" },
      { points: [[496, 291], [216, 291]] },
      { points: [[496, 195], [216, 195]] },
    ],
  },
  "physics-splats": {
    width: 960, height: 300,
    alt: "Why physics and splats scrub: when a scene loads, rigid bodies, joints and cloth are simulated once with fixed steps and stored, so a frame reads the stored state at t like a keyframe. Splat surfaces are sampled from signed-distance shapes or glTF meshes at a fixed spacing with a fixed pattern, and light and shadows are baked into their colours once. Per frame, only sorting and drawing remain.",
    text: [
      "load: physics (bodies, joints, cloth) -> simulate once, fixed steps -> stored poses per body",
      "load: splats (SDF shapes, glTF meshes) -> sample at `spacing` (fixed pattern) -> bake sun, shadows, lamps into colours",
      "frame at t: read the stored pose at t (like a keyframe) + sort and draw the splats -> same frame whether played or jumped to",
    ].join("\n"),
    boxes: [
      { x: 16, y: 30, w: 200, h: 80, title: "Bodies, joints, cloth", lines: ["\"body\": {} on a node"] },
      { x: 256, y: 30, w: 220, h: 80, title: "Simulate once", lines: ["fixed steps, at load"], strong: true },
      { x: 516, y: 30, w: 200, h: 80, title: "Stored poses", lines: ["per body, per step"] },
      { x: 16, y: 180, w: 200, h: 80, title: "SDF shapes, glTF", lines: ["\"splats\": { shapes }"] },
      { x: 256, y: 180, w: 220, h: 80, title: "Sample + bake light", lines: ["fixed pattern, at load"], strong: true },
      { x: 516, y: 180, w: 200, h: 80, title: "Splat cloud", lines: ["colours with light baked"] },
      { x: 756, y: 100, w: 188, h: 100, title: "Frame at t", lines: ["read pose at t,", "sort and draw splats"], mono: false },
    ],
    arrows: [
      { points: [[216, 70], [256, 70]] },
      { points: [[476, 70], [516, 70]] },
      { points: [[216, 220], [256, 220]] },
      { points: [[476, 220], [516, 220]] },
      { points: [[716, 70], [736, 70], [736, 130], [756, 130]] },
      { points: [[716, 220], [736, 220], [736, 170], [756, 170]] },
    ],
  },
}

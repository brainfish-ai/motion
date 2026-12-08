// The /start page's steps, shared by the page, its JSON-LD and start.md.
// Every command and file here was run as written in a fresh npm project.

export const startTitle = "Start: Your First 3D Scene in 5 Minutes"
export const startDescription = "Install Motion SDK from npm, write a typed 3D scene, render a frame headless, play it in the browser, then have Claude, Codex or Cursor build the next one."

export const tsconfig = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": true
  },
  "include": ["*.ts"]
}`

export const install = `mkdir my-scene && cd my-scene
npm init -y && npm pkg set type=module
npm install @motion-sdk/scene @motion-sdk/core
npm install -D typescript tsx @types/node`

export const build = `npx tsc
npx tsx scene.ts > scene.json`

export const cli = `cargo install --locked --git https://github.com/brainfish-ai/motion motion-sdk-cli
motion-sdk validate scene.json --final
motion-sdk render scene.json -t 1.2 -o frame.png
motion-sdk render scene.json --preset x_16x9 -o scene.mp4`

export const cliOutput = `scene.json: ok
scene.json -> frame.png (1920x1080, t=1.2s) on llvmpipe (LLVM 19.1.7, 256 bits) (Vulkan, Cpu) | 2 draws, 2 instances, 0 culled | init 134 ms, total 699 ms`

export const html = `<!doctype html>
<html>
  <body style="margin:0;background:#0a0a0a">
    <canvas id="scene" style="width:100vw;height:100vh;display:block"></canvas>
    <script type="module" src="./main.ts"></script>
  </body>
</html>`

export const main = `import { createPlayer } from "@motion-sdk/core"
import scene from "./scene.ts"

const canvas = document.getElementById("scene") as HTMLCanvasElement
const player = await createPlayer(canvas, scene)
console.log(\`playing on \${player.backend}\`)`

export const browser = `npm install -D vite
npx vite`

export const skills = "npx skills@latest add brainfish-ai/motion"
export const mcp = "claude mcp add --transport http motion-sdk https://motionsdk.dev/mcp"

export const prompt = `Use Motion SDK to build a six-second seamless loop: a ceramic cup on a wooden table with steam rising and a slow orbiting camera.
Read https://motionsdk.dev/llms.txt and follow the motion-sdk skill.
Write a typed scene with @motion-sdk/scene in scene.ts. Run npx tsc and motion-sdk validate until there are no issues, render a still with motion-sdk render -t 3, look at it and fix anything wrong, then export an MP4. Don't say it's done until you've checked the frame.`

export const steps = [
  { id: "install", name: "Install the packages", text: "Create a project and install @motion-sdk/scene and @motion-sdk/core from npm, with TypeScript and tsx to run scene files." },
  { id: "scene", name: "Write a scene", text: "Write scene.ts with defineScene: a camera, a light rig, two materials, two nodes and one keyframed track." },
  { id: "build", name: "Check and build it", text: "Run npx tsc to type-check the scene, then npx tsx scene.ts > scene.json to build the scene document." },
  { id: "render", name: "Render a frame and a video", text: "Install the motion-sdk CLI with cargo, validate the scene and render a PNG frame and an MP4 headless." },
  { id: "browser", name: "Play it in the browser", text: "Load the same scene into a canvas with createPlayer from @motion-sdk/core and run it with Vite." },
  { id: "agent", name: "Have your agent do it", text: "Add the motion-sdk skill or the MCP server to Claude Code, Codex or Cursor and ask for a scene in plain words." },
]

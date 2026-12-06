# @motion-sdk/mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server for Motion SDK. One set of tools runs two ways:

- **Local** (stdio, or `--http`): every tool, including the ones that run scene code and the native `motion-sdk` renderer on your machine.
- **Remote** (Streamable HTTP, `apps/mcp` on Vercel): only the read-only tools. It never runs your code, reads files or renders.

| Tool | Local | Remote | |
| --- | --- | --- | --- |
| `search_docs`, `list_docs`, `read_doc` | yes | yes | The motionsdk.dev docs and the agent skills as Markdown. |
| `list_examples`, `get_example` | yes | yes | The typed examples in `examples/ts` (source or built JSON). |
| `get_schema` | yes | yes | The scene JSON Schema. |
| `validate_scene` | yes | yes | The engine's validator (authoring wasm; falls back to `motion-sdk validate`). |
| `typecheck_scene` | yes | yes | Strict TypeScript against `@motion-sdk/scene`, in memory. |
| `build_scene` | yes | no | Runs the TS in a child Node process, returns validated JSON. |
| `render_still`, `render_video` | yes | no | Headless PNG, MP4 or GIF through the `motion-sdk` CLI. |
| `img2scene_compare` | yes | no | img2scene plugin: score a render against a reference photo. |
| `img2scene_mesh` | opt-in | no | Image to GLB with `MOTION_IMG2MESH_CMD` / `MOTION_IMG2MESH_URL`. |

Resources: `motion://docs/<page>`, `motion://skills/<name>`, `motion://schema/scene.json`. Prompt: `create_scene`.

## Build and Run

```bash
npm ci
scripts/build-wasm.sh webgpu-authoring          # optional: the wasm validator
npm run build -w @motion-sdk/mcp                # dist/content.json, dist/wasm, dist/cli.js
cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene   # for render and img2scene tools
node packages/mcp/dist/cli.js                   # stdio
node packages/mcp/dist/cli.js --http --port 3333            # http://127.0.0.1:3333/mcp
npm test -w @motion-sdk/mcp                     # MOTION_SDK_BIN=... also runs the render tests
```

Client setup (Cursor, Claude Desktop, Claude Code, remote URL) is in [the docs](../../apps/docs/content/docs/agents/mcp.mdx).

## Layout

- `src/server.ts`: the shared server (tools, resources, prompt), `mode: "local" | "remote"`.
- `src/tools-local.ts`, `src/local.ts`: local-only tools.
- `src/http.ts`: stateless Streamable HTTP handler with optional bearer auth (`MOTION_MCP_TOKEN`), a per-IP rate limit and a body cap.
- `src/cli.ts`: the `motion-sdk-mcp` binary. `src/vercel.ts`: the remote function, bundled by `scripts/build.mjs --remote` into `apps/mcp/api/mcp.mjs`.
- `scripts/build.mjs`: generates the content from the repository (docs via `apps/docs/lib/markdown.mjs`, skills, examples, schema, scene sources, TypeScript's ES2022 lib).

Nothing here is imported by `@motion-sdk/core` or any browser bundle.

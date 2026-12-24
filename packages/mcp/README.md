# @motion-sdk/mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server for Motion SDK. One set of tools runs two ways:

- **Local** (stdio, or `--http`): every tool, including the ones that run scene code and the native `motion-sdk` renderer on your machine.
- **Remote** (Streamable HTTP at `https://motionsdk.dev/mcp`, deployed with the docs site): only the read-only tools, behind GitHub sign-in (OAuth 2.1 per the MCP authorization spec). It never runs your code, reads files or renders.

| Tool | Local | Remote | |
| --- | --- | --- | --- |
| `search_docs`, `list_docs`, `read_doc` | yes | yes | The motionsdk.dev docs and the agent skills as Markdown. |
| `list_examples`, `get_example` | yes | yes | The typed examples in `examples/ts` (source or built JSON). |
| `get_schema` | yes | yes | The scene JSON Schema. |
| `validate_scene` | yes | yes | The engine's validator (authoring wasm; falls back to `motion-sdk validate`). |
| `typecheck_scene` | yes | yes | Strict TypeScript against `@motion-sdk/scene`, in memory. |
| `build_scene` | yes | no | Runs the TS in a child Node process, returns validated JSON. |
| `render_still`, `render_video` | yes | no | Headless PNG, MP4 or GIF through the `motion-sdk` CLI. |
| `studio_preview` | yes | no | 2x2 sheet (front, right, top, three-quarter) framed to the scene, GPU or CPU. |
| `export_glb` | yes | no | The scene at time `t` as a binary glTF file. |
| `verify_scene` | yes | no | Motion checks, the same report as `motion-sdk verify --json`. |
| `patch_scene` | yes | no | RFC 6902 operations on the scene the warm worker holds. |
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
node packages/mcp/dist/cli.js --http --port 3333            # http://127.0.0.1:3333/mcp, no auth
npm test -w @motion-sdk/mcp                     # MOTION_SDK_BIN=... also runs the render tests
```

`render_still`, `verify_scene` and `patch_scene` run on a warm `motion-sdk worker` (`src/worker.ts`): one process started on first use that keeps the GPU, pipelines, scenes and built geometry between calls, restarts after a crash and stops with the server. `MOTION_MCP_WORKER=0` starts the CLI per call instead.

Client setup (Cursor, Claude Desktop, Claude Code, remote URL) and deployment are in [the docs](https://motionsdk.dev/docs/agents/mcp).

## Publishing

`.github/workflows/publish-mcp.yml` packs the package on PRs that touch it and publishes from a `mcp-v<version>` tag or a manual run with `dry_run` unchecked, with npm trusted publishing and provenance.

## Layout

- `src/server.ts`: the shared server (tools, resources, prompt), `mode: "local" | "remote"`.
- `src/tools-local.ts`, `src/local.ts`: local-only tools. `src/worker.ts`: the warm worker client (JSON-RPC over stdio, restart, shutdown).
- `src/http.ts`: stateless Streamable HTTP handler with a rate limit (per GitHub user remotely) and a body cap.
- `src/auth.ts`, `src/remote.ts`: GitHub sign-in. The server is its own OAuth 2.1 authorization server (PKCE, RFC 9728 and RFC 8414 metadata, dynamic client registration) that delegates login to a GitHub OAuth App and issues its own sealed, short-lived tokens. No database. Env: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `MOTION_MCP_PUBLIC_URL`, `MOTION_MCP_ALLOWLIST`, `MOTION_MCP_AUTH_SECRET`, `MOTION_MCP_RATE_LIMIT`. Per-IP limits (express-rate-limit) cover `/mcp` before the token check and the consent and callback routes.
- `src/tracking.ts`, `src/consent.ts`: optional sign-in capture on the remote server. Sign-in shows an opt-in page (unticked "Email me Motion SDK updates") and asks GitHub for `user:email`; the verified primary email goes to a Resend segment (subscribed only if ticked; an existing contact is never unsubscribed) and sign-ins and tool calls go to PostHog. Fire-and-forget, off without its env: `RESEND_API_KEY`, `MOTION_MCP_RESEND_AUDIENCE_ID`, `POSTHOG_KEY`, `POSTHOG_HOST`.
- `src/cli.ts`: the `motion-sdk-mcp` binary. `src/vercel.ts`: the remote function, bundled by `scripts/build.mjs --remote` into `apps/docs/out/api/mcp.mjs` after the docs build.
- `scripts/build.mjs`: generates the content from the repository (docs via `apps/docs/lib/markdown.mjs`, skills, examples, schema, scene sources, TypeScript's ES2022 lib).

Nothing here is imported by `@motion-sdk/core` or any browser bundle.

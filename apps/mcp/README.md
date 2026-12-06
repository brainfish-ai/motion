# apps/mcp

The remote Motion SDK MCP server: a Vercel project with one Node function, `api/mcp.mjs` (served at `/mcp` and `/api/mcp`). The function is generated, not committed:

```bash
scripts/build-wasm.sh webgpu-authoring          # the validator, inlined into the function
node packages/mcp/scripts/build.mjs --remote    # writes apps/mcp/api/mcp.mjs
npx vercel deploy apps/mcp                      # preview deployment
```

It registers only the read-only tools (docs, examples, schema, validate, typecheck). Env: `MOTION_MCP_TOKEN` (optional bearer token), `MOTION_MCP_RATE_LIMIT` (requests per minute per IP, default 60). See `packages/mcp` and `apps/docs/content/docs/agents/mcp.mdx`.

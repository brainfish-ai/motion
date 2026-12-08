# Motion SDK website

The agent-first Motion SDK website at **https://motionsdk.dev** uses Next.js with Fumadocs (`fumadocs-core` + `fumadocs-mdx`), Tailwind CSS 4 and Geist. It builds as a static export; no application server is required.

## Local development and checks

Run these commands from the repository root:

```bash
npm install
npm run dev -w @motion-sdk/docs    # http://localhost:5400
node apps/docs/scripts/prepare.mjs
npm run check -w @motion-sdk/docs
npm run build -w @motion-sdk/docs  # static site in apps/docs/out
```

- Pages are MDX under `apps/docs/content/docs/`, with each folder's `meta.json` defining sidebar order.
- `<SchemaTable def="Material" />` renders properties from `schema/scene.schema.json`, generated from the Rust spec types.
- `<Example name="water" />` shows `apps/docs/examples/water.json` and its render under `apps/docs/public/renders/`.
- `apps/docs/scripts/prepare.mjs` runs before dev and build. It preserves benchmark assets and generates Markdown pages, `apps/docs/public/llms.txt`, `apps/docs/public/llms-full.txt`, and per-section agent documents.
- The same script generates `apps/docs/public/search-index.json` in sidebar order: compact `{title,url,description,text}` entries with site-relative page URLs and plain searchable text capped at 3,000 characters per page. It also writes `apps/docs/public/sitemap.xml` (home and every docs page) and `apps/docs/public/robots.txt` (all crawlers allowed). Canonical links use `https://motionsdk.dev`.

## Live demo assets

Markdown/search preparation does not require a WASM build. The live browser demo does require the generated SDK WASM assets under `packages/core/wasm/`; build them before bundling the demo if they are absent:

```bash
rustup target add wasm32-unknown-unknown
npm run build:wasm
```

This requires Rust/Cargo and network access for dependencies and pinned tooling. `scripts/build-wasm.sh` obtains matching `wasm-bindgen` and Binaryen tools when necessary. The demo bundling step is maintained separately from documentation preparation; run that step before the final site export, and include its generated browser assets in the deployment.

## Static deployment to motionsdk.dev

1. Install dependencies, prepare the live demo assets, run the docs checks, and run `npm run build -w @motion-sdk/docs`.
2. Publish the **contents** of `apps/docs/out/` to the static host serving `https://motionsdk.dev`. Preserve all exported HTML, Next.js assets, Markdown, agent documents, search index, sitemap, crawler rules, and demo/WASM files.
3. Configure the host to resolve extensionless paths such as `/docs` and `/docs/concepts/scenes` to their exported HTML files. Use the exported 404 page for missing routes rather than an SPA fallback, and serve `.wasm` files as `application/wasm`.
4. Verify the home page, a deep docs link, live demo, `/llms.txt`, `/docs/index.md`, `/search-index.json`, `/sitemap.xml`, and `/robots.txt` on the deployed origin.

Do not use `next start` for this static export. Hosting setup, DNS records, TLS, and domain attachment are deployment-operator responsibilities: these instructions and build scripts do not change DNS or provision/deploy hosting.

## Web analytics

The site sends page views and interaction events to PostHog when `NEXT_PUBLIC_POSTHOG_KEY` is set at build time (`NEXT_PUBLIC_POSTHOG_HOST` defaults to `https://us.i.posthog.com`). Without the key, nothing loads and nothing is sent, so local builds and forks are silent. The deploy workflow reads both values from the Vercel project's env (production for `main`, preview otherwise).

- `components/analytics.tsx` loads the client after the page is idle, from a tree-shaken bundle `scripts/prepare.mjs` builds from `lib/posthog-entry.mjs`. It never loads in the SDK packages.
- Visitors with Do Not Track or Global Privacy Control on are not tracked. Session replay, surveys, feature flags and remote scripts are off, and autocapture never records input values.
- On the deployed site, requests go through the same-origin `/ingest` rewrite in `vercel.json`.
- Named events come from `track()` in `lib/analytics.ts`: `prompt_copied`, `install_command_copied`, `code_copied`, `mcp_setup_copied`, `quickstart_opened`, `docs_search_opened`, `docs_search`, `docs_search_result_clicked`, `demo_opened`, `demo_loaded`, `demo_played`, `demo_action`, `demo_fullscreen`, `live_example_started` and `outbound_link_clicked`. PostHog autocapture records `$pageview` (including client-side route changes), `$pageleave` and `$autocapture` clicks.

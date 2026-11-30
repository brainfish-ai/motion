# Motion SDK docs

The docs site: Next.js with Fumadocs (`fumadocs-core` + `fumadocs-mdx`), Tailwind CSS 4 and Geist, the same stack as Vercel's ui SDK docs. It's a static export.

```bash
npm install                        # from the repo root
npm run dev -w @motion-sdk/docs    # http://localhost:5400
npm run build -w @motion-sdk/docs  # static site in apps/docs/out
```

- Pages are MDX in `content/docs/<section>/`, with `meta.json` for the sidebar order.
- `<SchemaTable def="Material" />` renders a type's properties from `schema/scene.schema.json`, which is generated from the Rust spec types.
- `<Example name="water" />` shows `examples/water.json` and its render in `public/renders/`.
- `scripts/prepare.mjs` writes every page as Markdown before dev and build.

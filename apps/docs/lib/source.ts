import { loader } from "fumadocs-core/source"
import { metaSchema, pageSchema } from "fumadocs-core/source/schema"
import { applyMdxPreset } from "fumadocs-mdx/config"
import { defineDocs } from "fumadocs-mdx/macro"

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: pageSchema,
    mdxOptions: applyMdxPreset({
      // Plain <img> tags: images in public/ may be copied in by
      // scripts/prepare.mjs, so don't make the bundler import them.
      remarkImageOptions: { useImport: false, onError: "ignore" },
      rehypeCodeOptions: {
        themes: { light: "github-light-default", dark: "github-dark-default" },
      },
    }),
  },
  meta: { schema: metaSchema },
})

// Every page under /docs. Each top-level folder is a section with its own
// sidebar, like ui-sdk: Get Started and Concepts, Features, Reference, Guides
// and Agents.
const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
})

export { source }

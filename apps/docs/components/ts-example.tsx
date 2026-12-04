import { readFileSync } from "node:fs"
import path from "node:path"
import { highlight } from "fumadocs-core/highlight"
import { repoRoot } from "@/lib/schema.mjs"
import { CodeEditor } from "./code-editor"

const themes = { light: "github-light-default", dark: "github-dark-default" } as const

/**
 * A typed TypeScript example from `examples/ts/<file>`, highlighted like the
 * page's code blocks. `tsc -p examples/ts` type-checks every file there (the
 * browser snippets in `examples/ts/browser/` use `examples/ts/browser/tsconfig.json`).
 */
export async function TsExample({ file, caption }: { file: string; caption?: string }) {
  const code = readFileSync(path.join(repoRoot, "examples/ts", file), "utf8").trim()
  const out = await highlight(code, { lang: "ts", themes, defaultColor: false })
  const href = `https://github.com/brainfish-ai/motion/blob/main/examples/ts/${file}`
  return (
    <figure className="my-6">
      <CodeEditor code={code} title={`examples/ts/${file}`} lang="ts">
        {out}
      </CodeEditor>
      <figcaption className="mt-1.5 text-[13px] text-subtle">
        {caption ? `${caption} ` : ""}
        <a href={href}>Source on GitHub</a>
      </figcaption>
    </figure>
  )
}

import { readFileSync } from "node:fs"
import path from "node:path"
import { highlight } from "fumadocs-core/highlight"
import { repoRoot } from "@/lib/schema.mjs"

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
      <figcaption className="border border-b-0 border-border px-4 py-2 font-mono text-xs text-foreground/60">
        examples/ts/{file}
      </figcaption>
      <div className="code overflow-x-auto border border-border bg-card px-4 py-3 font-mono text-[13px] leading-[1.6]">
        {out}
      </div>
      <figcaption className="mt-1 text-[13px] text-subtle">
        {caption ? `${caption} ` : ""}
        <a href={href}>Source on GitHub</a>
      </figcaption>
    </figure>
  )
}

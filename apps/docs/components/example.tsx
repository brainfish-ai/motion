import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { highlight } from "fumadocs-core/highlight"
import { docsRoot, repoRoot } from "@/lib/schema.mjs"

const themes = { light: "github-light-default", dark: "github-dark-default" } as const

/** A TypeScript snippet, highlighted like the page's code blocks. */
export async function TsSnippet({ code, title }: { code: string; title?: string }) {
  const out = await highlight(code, { lang: "ts", themes, defaultColor: false })
  const body = (
    <div className="code overflow-x-auto border border-border bg-card px-4 py-3 font-mono text-[13px] leading-[1.6]">
      {out}
    </div>
  )
  if (!title) return <div className="my-4">{body}</div>
  return (
    <figure className="my-4">
      <figcaption className="border border-b-0 border-border px-4 py-2 font-mono text-xs text-foreground/60">
        {title}
      </figcaption>
      {body}
    </figure>
  )
}

/** A JSON snippet, highlighted like the page's code blocks. */
export async function Json({ code, title }: { code: string; title?: string }) {
  const out = await highlight(code, { lang: "json", themes, defaultColor: false })
  const body = (
    <div className="code overflow-x-auto border border-border bg-card px-4 py-3 font-mono text-[13px] leading-[1.6]">
      {out}
    </div>
  )
  if (!title) return <div className="my-4">{body}</div>
  return (
    <figure className="my-4">
      <figcaption className="border border-b-0 border-border px-4 py-2 font-mono text-xs text-foreground/60">
        {title}
      </figcaption>
      {body}
    </figure>
  )
}

/** The render of `examples/<name>.json` made by scripts/render-examples.mjs. */
export function renderOf(name: string) {
  for (const ext of ["gif", "png", "jpg"]) {
    const file = `renders/${name}.${ext}`
    if (existsSync(path.join(docsRoot, "public", file))) return `/${file}`
  }
  return undefined
}

/**
 * A runnable example: the typed scene from `examples/ts/docs/<name>.ts`
 * (generated from `apps/docs/examples/<name>.json`, validated in CI) and its
 * render, made with our own CLI.
 */
export async function Example({
  name,
  caption,
  showCode = true,
}: {
  name: string
  caption?: string
  showCode?: boolean
}) {
  const file = path.join(repoRoot, "examples/ts/docs", `${name}.ts`)
  const code = readFileSync(file, "utf8").trim()
  const src = renderOf(name)
  return (
    <figure className="my-6">
      {src && (
        <div className="overflow-hidden border border-border bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={caption ?? `Render of the ${name} example`}
            className="mx-auto block h-auto max-h-[420px] w-auto max-w-full"
            loading="lazy"
          />
        </div>
      )}
      {showCode && <TsSnippet code={code} />}
      <figcaption className="text-[13px] text-subtle">
        {caption ? `${caption} ` : ""}
        <code>examples/ts/docs/{name}.ts</code> · render it with{" "}
        <code>node examples/ts/docs/{name}.ts &gt; {name}.json &amp;&amp; motion-sdk render {name}.json -t 1 -o {name}.png</code>
      </figcaption>
    </figure>
  )
}

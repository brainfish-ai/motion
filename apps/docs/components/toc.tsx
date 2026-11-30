import type { TableOfContents } from "fumadocs-core/toc"

export function Toc({ toc, markdown }: { toc: TableOfContents; markdown: string }) {
  return (
    <aside className="hidden w-56 shrink-0 xl:block">
      <div className="sticky top-14 max-h-[calc(100dvh-3.5rem)] overflow-y-auto pt-10 pb-10 text-[13px]">
        {toc.length > 0 && (
          <>
            <p className="mb-2 font-medium text-foreground">On this page</p>
            <ul className="flex flex-col gap-1.5">
              {toc.map((item) => (
                <li key={item.url} style={{ paddingInlineStart: (item.depth - 2) * 12 }}>
                  <a href={item.url} className="text-foreground/60 hover:text-foreground">
                    {item.title}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-6">
          <a href={markdown} className="text-foreground/60 hover:text-foreground">
            View as Markdown
          </a>
        </p>
      </div>
    </aside>
  )
}

"use client"

import type * as PageTree from "fumadocs-core/page-tree"
import Link from "next/link"
import { usePathname } from "next/navigation"

function Items({ nodes, current }: { nodes: PageTree.Node[]; current: string }) {
  return (
    <>
      {nodes.map((node, i) => {
        if (node.type === "separator") {
          return (
            <li key={i} className="mt-5 mb-1 px-3 text-[12px] font-medium tracking-wide text-subtle uppercase first:mt-0">
              {node.name}
            </li>
          )
        }
        if (node.type === "folder") {
          return (
            <li key={i} className="mt-4">
              <span className="block px-3 pb-1 text-[13px] font-medium text-foreground">{node.name}</span>
              <ul className="flex flex-col">
                {node.index && <Item url={node.index.url} name={node.index.name} current={current} />}
                <Items nodes={node.children} current={current} />
              </ul>
            </li>
          )
        }
        return <Item key={i} url={node.url} name={node.name} current={current} />
      })}
    </>
  )
}

function Item({ url, name, current }: { url: string; name: React.ReactNode; current: string }) {
  const active = current === url
  return (
    <li>
      <Link
        href={url}
        aria-current={active ? "page" : undefined}
        className="block px-3 py-[5px] text-[14px] text-foreground/65 transition-colors hover:text-foreground aria-[current=page]:bg-foreground/[0.05] aria-[current=page]:font-medium aria-[current=page]:text-foreground"
      >
        {name}
      </Link>
    </li>
  )
}

export function Sidebar({ nodes }: { nodes: PageTree.Node[] }) {
  const current = usePathname().replace(/\/$/, "") || "/"
  return (
    <nav aria-label="Docs" className="overflow-y-auto px-3 pt-6 pb-10">
      <ul className="flex flex-col">
        <Items nodes={nodes} current={current} />
      </ul>
    </nav>
  )
}

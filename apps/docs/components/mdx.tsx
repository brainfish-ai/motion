import Link from "next/link"
import type { ComponentProps, ReactNode } from "react"
import { ErrorCode } from "./error-code"
import { Example } from "./example"
import { Quickstart } from "./quickstart"
import { SchemaTable } from "./schema-table"
import { TypeIndex } from "./type-index"
import { TsExample } from "./ts-example"
import { BarChart, BenchChart, AuthoringChart } from "./bar-chart"
import { Pipeline, Architecture } from "./pipeline"

function heading(Tag: "h2" | "h3" | "h4", className: string) {
  return function Heading({ id, children, ...props }: ComponentProps<"h2">) {
    return (
      <Tag id={id} className={`scroll-mt-20 ${className}`} {...props}>
        <a href={`#${id}`} className="outline-none hover:underline hover:underline-offset-4">
          {children}
        </a>
      </Tag>
    )
  }
}

export function Cards({ children }: { children: ReactNode }) {
  return <div className="my-6 grid gap-3 sm:grid-cols-2">{children}</div>
}

export function Card({
  title,
  href,
  description,
}: {
  title: string
  href: string
  description?: string
}) {
  return (
    <Link
      href={href}
      className="block border border-border bg-card px-4 py-3 transition-colors hover:bg-foreground/[0.03]"
    >
      <span className="block text-[15px] font-medium">{title}</span>
      {description && (
        <span className="mt-1 block text-sm text-foreground/65">{description}</span>
      )}
    </Link>
  )
}

export function Callout({
  children,
  type = "note",
}: {
  children: ReactNode
  type?: "note" | "warning" | "todo"
}) {
  const label = { note: "Note", warning: "Warning", todo: "Coming soon" }[type]
  return (
    <div
      data-callout={type}
      className="my-6 border border-border bg-card px-4 py-3 text-[15px] text-foreground/80 [&>p]:my-1"
    >
      <strong className="me-1 font-medium text-foreground">{label}:</strong>
      {children}
    </div>
  )
}

export function Steps({ children }: { children: ReactNode }) {
  return (
    <div className="relative my-8 ms-3 border-s border-border/70 ps-6 [counter-reset:step] [&>h2]:[counter-increment:step] [&>h2]:before:absolute [&>h2]:before:-start-3 [&>h2]:before:flex [&>h2]:before:size-6 [&>h2]:before:items-center [&>h2]:before:justify-center [&>h2]:before:rounded-full [&>h2]:before:border [&>h2]:before:border-border [&>h2]:before:bg-background [&>h2]:before:font-mono [&>h2]:before:text-xs [&>h2]:before:content-[counter(step)] [&>h2:first-child]:mt-0">
      {children}
    </div>
  )
}

const text = "text-[16px] leading-[1.7] text-foreground/75 sm:text-[15px]"

export function getMDXComponents() {
  return {
    h2: heading("h2", "mt-12 mb-3 border-t border-hairline pt-8 text-xl font-medium tracking-[-0.01em]"),
    h3: heading("h3", "mt-8 mb-2 text-[17px] font-medium"),
    h4: heading("h4", "mt-6 mb-2 text-[15px] font-medium"),
    p: (props: ComponentProps<"p">) => <p className={`my-4 ${text}`} {...props} />,
    a: ({ href = "", ...props }: ComponentProps<"a">) =>
      href.startsWith("/") || href.startsWith("#") ? (
        <Link href={href} className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground" {...props} />
      ) : (
        <a href={href} className="text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground" {...props} />
      ),
    strong: (props: ComponentProps<"strong">) => <strong className="font-medium text-foreground" {...props} />,
    ul: (props: ComponentProps<"ul">) => <ul className={`my-4 flex list-disc flex-col gap-1.5 ps-5 marker:text-foreground/25 ${text}`} {...props} />,
    ol: (props: ComponentProps<"ol">) => <ol className={`my-4 flex list-decimal flex-col gap-1.5 ps-5 marker:text-foreground/40 ${text}`} {...props} />,
    li: (props: ComponentProps<"li">) => <li className="ps-1 [&>p]:my-0" {...props} />,
    blockquote: (props: ComponentProps<"blockquote">) => <blockquote className="my-5 border-s-2 border-foreground/15 ps-4 text-foreground/70" {...props} />,
    hr: () => <hr className="my-10 border-border/70" />,
    table: (props: ComponentProps<"table">) => (
      <div className="my-6 overflow-x-auto border border-border">
        <table className="w-full border-collapse text-sm [&_tr:last-child>td]:border-0" {...props} />
      </div>
    ),
    th: (props: ComponentProps<"th">) => <th className="border-b border-border/70 px-3 py-2 text-start text-[13px] font-normal whitespace-nowrap text-subtle" {...props} />,
    td: (props: ComponentProps<"td">) => <td className="border-b border-border/60 px-3 py-2 align-top text-foreground/80" {...props} />,
    // eslint-disable-next-line @next/next/no-img-element
    img: (props: ComponentProps<"img">) => <img className="my-6 border border-border" alt="" {...props} />,
    pre: ({ className, title, icon: _icon, ...props }: ComponentProps<"pre"> & { icon?: string }) => (
      <figure className="my-5 border border-border bg-card">
        {title && <figcaption className="border-b border-border px-4 py-2 font-mono text-[12px] text-subtle">{title}</figcaption>}
        <pre className={`${className ?? ""} overflow-x-auto px-4 py-3 text-[13px] leading-[1.6]`} {...props} />
      </figure>
    ),
    code: (props: ComponentProps<"code">) => <code className="font-mono text-[0.9em]" {...props} />,
    Cards,
    Card,
    Callout,
    Quickstart,
    Steps,
    Example,
    SchemaTable,
    ErrorCode,
    TypeIndex,
    TsExample,
    BarChart,
    BenchChart,
    AuthoringChart,
    Pipeline,
    Architecture,
  }
}

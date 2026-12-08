import Link from "next/link"
import { Fragment, type ReactNode } from "react"
import { defPages, describeDef } from "@/lib/schema.mjs"

type Field = {
  name: string
  type: string
  required: boolean
  default?: string
  description?: string
}
type Described = {
  name: string
  description?: string
  type?: string
  fields: Field[]
  values: { value: unknown; description?: string }[]
  variants: { name: string; description?: string; type?: string; fields: Field[] }[]
}

// `Color | [x, y, z]`, with every `$def` name linked to the page that documents it.
function TypeLinks({ type }: { type: string }) {
  const pages: Record<string, string> = defPages()
  const parts = type.split(/(\b[A-Z][A-Za-z]+\b)/g)
  return (
    <code className="text-[13px]">
      {parts.map((part, i) =>
        pages[part] ? (
          <Link
            key={i}
            href={`${pages[part]}#${part.toLowerCase()}`}
            className="text-blue underline-offset-2 hover:underline"
          >
            {part}
          </Link>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </code>
  )
}

// Inline `code` in schema descriptions, which are Markdown-ish doc comments.
function Prose({ text }: { text?: string }) {
  if (!text) return null
  const out: ReactNode[] = []
  text
    .replace(/\n(?!\n)/g, " ")
    .split(/(`[^`]+`)/g)
    .forEach((part, i) => {
      out.push(
        part.startsWith("`") ? (
          <code key={i} className="text-[13px]">
            {part.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{part.replace(/\[`?([^\]`]+)`?\]/g, "$1")}</Fragment>
        )
      )
    })
  return <>{out}</>
}

const th =
  "border-b border-border/70 px-3 py-2 text-start align-bottom text-[13px] font-normal whitespace-nowrap text-subtle"
const td = "border-b border-border/60 px-3 py-2 align-top text-foreground/80"

function Fields({ fields }: { fields: Field[] }) {
  return (
    <div className="my-4 overflow-x-auto border border-border">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className={th}>Property</th>
            <th className={th}>Type</th>
            <th className={th}>Default</th>
            <th className={th}>Description</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.name}>
              <td className={`${td} font-mono text-[13px] whitespace-nowrap`}>
                {f.name}
                {f.required && <span className="ms-1 text-destructive">*</span>}
              </td>
              <td className={td}>
                <TypeLinks type={f.type} />
              </td>
              <td className={`${td} font-mono text-[13px]`}>
                {f.default ?? (f.required ? "required" : "-")}
              </td>
              <td className={td}>
                <Prose text={f.description} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The reference for one type in the scene schema: its properties with type,
 * default and description, its string values, or its `{"variant": {...}}`
 * forms. Generated from `schema/scene.schema.json` on every build.
 */
export function SchemaTable({ def, title }: { def: string; title?: string }) {
  const d: Described = describeDef(def)
  return (
    <section className="my-8" data-schema={def}>
      <h3
        id={def.toLowerCase()}
        className="mt-8 mb-2 scroll-mt-20 font-mono text-[15px] font-medium"
      >
        {title ?? def}
      </h3>
      {d.description && (
        <p className="my-2 text-[15px] leading-[1.65] text-foreground/75">
          <Prose text={d.description} />
        </p>
      )}
      {d.type && (
        <p className="my-2 text-sm">
          Type: <TypeLinks type={d.type} />
        </p>
      )}
      {d.fields.length > 0 && <Fields fields={d.fields} />}
      {d.values.length > 0 && (
        <div className="my-4 overflow-x-auto border border-border">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className={th}>Value</th>
                <th className={th}>Description</th>
              </tr>
            </thead>
            <tbody>
              {d.values.map((v) => (
                <tr key={String(v.value)}>
                  <td className={`${td} font-mono text-[13px] whitespace-nowrap`}>
                    {JSON.stringify(v.value)}
                  </td>
                  <td className={td}>
                    <Prose text={v.description} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.variants.map((v) => (
        <div key={v.name} className="my-5">
          <p className="text-sm">
            <code className="text-[13px]">
              {`{"${v.name}": `}
              {v.type ? <TypeLinks type={v.type} /> : "{ … }"}
              {"}"}
            </code>
            {v.description && (
              <span className="ms-2 text-foreground/75">
                <Prose text={v.description} />
              </span>
            )}
          </p>
          {v.fields.length > 0 && <Fields fields={v.fields} />}
        </div>
      ))}
    </section>
  )
}

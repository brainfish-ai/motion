import Link from "next/link"
import { defPages, describeDef, sceneSchema } from "@/lib/schema.mjs"

const firstSentence = (s = "") => s.split(/(?<=\.)\s/)[0]

/** Every `$def` in the schema, linked to the page that documents it. */
export function TypeIndex() {
  const pages: Record<string, string> = defPages()
  const names = Object.keys(sceneSchema().$defs).sort()
  return (
    <div className="my-6 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border text-foreground/60">
            <th className="py-2 pr-4 font-medium">Type</th>
            <th className="py-2 font-medium">Description</th>
          </tr>
        </thead>
        <tbody>
          {names.map((name) => (
            <tr key={name} className="border-b border-border align-top">
              <td className="py-2 pr-4">
                <Link href={`${pages[name]}#${name.toLowerCase()}`} className="font-mono text-[13px] underline underline-offset-4">
                  {name}
                </Link>
              </td>
              <td className="py-2 text-foreground/75">{firstSentence(describeDef(name).description)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

import errors from "../reference/errors.json"
import { prettyJson as pretty } from "@/lib/json.mjs"
import { Json } from "./example"

type Entry = {
  description: string
  severity: string
  mode?: string
  scene?: string
  patch?: string
  player_only?: boolean
  path: string
  message: string
  suggested_fix: string
}


/** One validator code: what triggers it and the real message and fix. */
export function ErrorCode({ code }: { code: string }) {
  const e = (errors as Record<string, Entry>)[code]
  if (!e) throw new Error(`unknown error code ${code}`)
  const source = e.patch ?? e.scene
  return (
    <div className="my-4">
      <p className="text-[15px] leading-7 text-foreground/80">
        <span className="mr-2 inline-block border border-border px-1.5 font-mono text-xs uppercase">
          {e.severity}
        </span>
        {e.description}
        {e.player_only && " Only the lean player build reports this."}
      </p>
      {source && (
        <Json
          code={pretty(source)}
          title={e.patch ? "Patch" : `Scene (${e.mode} mode)`}
        />
      )}
      <dl className="my-3 grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-foreground/55">Path</dt>
        <dd className="font-mono">{e.path || '""'}</dd>
        <dt className="text-foreground/55">Message</dt>
        <dd className="font-mono">{e.message}</dd>
        <dt className="text-foreground/55">Fix</dt>
        <dd className="font-mono break-words">{e.suggested_fix}</dd>
      </dl>
    </div>
  )
}

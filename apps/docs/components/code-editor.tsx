"use client"

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react"
import { CopyButton } from "./copy-button"

const LANG_LABELS: Record<string, string> = {
  ts: "TS",
  tsx: "TSX",
  typescript: "TS",
  js: "JS",
  jsx: "JSX",
  json: "JSON",
  jsonc: "JSON",
  bash: "SH",
  sh: "SH",
  shell: "SH",
  zsh: "SH",
  rust: "RS",
  rs: "RS",
  toml: "TOML",
  md: "MD",
  mdx: "MDX",
  css: "CSS",
  html: "HTML",
  text: "TXT",
  txt: "TXT",
}

export function CodeEditor({
  code,
  html,
  children,
  title,
  lang,
  copyLabel = "Copy",
  ariaLabel = "Code",
  className = "",
  bordered = true,
  maxHeight,
}: {
  code: string
  html?: string
  children?: ReactNode
  title?: string
  lang?: string
  copyLabel?: string
  ariaLabel?: string
  className?: string
  bordered?: boolean
  maxHeight?: number | string
}) {
  const normalizedLang = lang?.toLowerCase()
  const badge = normalizedLang ? (LANG_LABELS[normalizedLang] ?? normalizedLang.toUpperCase()) : undefined
  const bodyStyle = maxHeight !== undefined ? { maxHeight } : undefined
  return (
    <div className={`code-editor ${bordered ? "code-editor-bordered" : ""} ${className}`.trim()}>
      <div className="demos-code-bar">
        <span className="demos-code-tab">
          {badge && (
            <span className="demos-code-lang" data-lang={normalizedLang}>
              {badge}
            </span>
          )}
          {title && <span>{title}</span>}
        </span>
        <CopyButton text={code} label={copyLabel} event="code_copied" props={{ lang: normalizedLang, title, block: "example" }} />
      </div>
      {children ? (
        <div className="demos-code-body" style={bodyStyle} tabIndex={0} aria-label={ariaLabel}>
          {children}
        </div>
      ) : html ? (
        <div
          className="demos-code-body"
          style={bodyStyle}
          tabIndex={0}
          aria-label={ariaLabel}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div className="demos-code-body" style={bodyStyle} tabIndex={0} aria-label={ariaLabel}>
          <pre>
            <code>{code}</code>
          </pre>
        </div>
      )}
    </div>
  )
}

export function MdxPre({
  className,
  title,
  icon: _icon,
  "data-language": dataLanguage,
  ...props
}: ComponentProps<"pre"> & { icon?: string; "data-language"?: string }) {
  const preRef = useRef<HTMLPreElement>(null)
  const [text, setText] = useState("")
  useEffect(() => {
    setText(preRef.current?.innerText ?? "")
  }, [props.children])

  const langMatch = className?.match(/language-([a-z0-9_-]+)/i)
  const lang = dataLanguage ?? langMatch?.[1]
  const normalizedLang = lang?.toLowerCase()
  const badge = normalizedLang ? (LANG_LABELS[normalizedLang] ?? normalizedLang.toUpperCase()) : undefined

  return (
    <div className="my-5 code-editor code-editor-bordered">
      <div className="demos-code-bar">
        <span className="demos-code-tab">
          {badge && (
            <span className="demos-code-lang" data-lang={normalizedLang}>
              {badge}
            </span>
          )}
          {title && <span>{title}</span>}
        </span>
        <CopyButton text={text} label="Copy" event={/^(npx|npm|pnpm|yarn|bun|cargo|claude mcp)\b/.test(text.trim()) ? "install_command_copied" : "code_copied"} props={{ lang: normalizedLang, title: typeof title === "string" ? title : undefined, block: "docs" }} />
      </div>
      <div className="demos-code-body">
        <pre ref={preRef} className={className} {...props} />
      </div>
    </div>
  )
}

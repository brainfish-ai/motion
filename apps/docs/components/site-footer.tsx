import { github, x } from "@/lib/sections"
import { ThemeToggle } from "./theme-toggle"

export function SiteFooter() {
  return <footer className="site-footer"><div className="container footer-inner"><div><a className="wordmark" href="/">motion sdk</a><p>A library of motion for agents.</p></div><nav aria-label="Footer"><a href="/docs">Documentation</a><a href="/llms.txt">llms.txt</a><a href={github}>Source code ↗</a><a href={x}>X ↗</a></nav><ThemeToggle /></div></footer>
}

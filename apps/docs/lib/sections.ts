// The site's sections: a tab in the header and a sidebar each. `/docs` itself
// (Get Started) shares the Concepts sidebar.
export const sections = [
  { id: "concepts", title: "Docs", href: "/docs" },
  { id: "features", title: "Features", href: "/docs/features" },
  { id: "reference", title: "Reference", href: "/docs/reference" },
  { id: "guides", title: "Guides", href: "/docs/guides" },
  { id: "learn", title: "Learn", href: "/docs/learn" },
  { id: "agents", title: "Agents", href: "/docs/agents" },
] as const

// Header-only links that are not docs sections (no sidebar). /assets carries
// the whole library index, so pages don't prefetch it in the background.
export const extraNav = [
  { id: "demos", title: "Demos", href: "/demos" },
  { id: "prompts", title: "Prompts", href: "/prompts" },
  { id: "assets", title: "Assets", href: "/assets", prefetch: false },
] as const

export type Section = (typeof sections)[number]["id"]

export function sectionOf(slugs: string[]): Section {
  const first = slugs[0]
  return (sections.find((s) => s.id === first)?.id ?? "concepts") as Section
}

export const github = "https://github.com/brainfish-ai/motion"
export const x = "https://x.com/usemotionsdk"

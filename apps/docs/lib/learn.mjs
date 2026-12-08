// Learn articles (/docs/learn/*): their MDX components as Markdown (for
// /docs/<page>.md, llms.txt and llms-full.txt) and their structured data
// (TechArticle or HowTo, FAQPage and BreadcrumbList JSON-LD).

import { diagrams } from "./learn-diagrams.mjs"

const attr = (tag, name) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]

/** `<Diagram>`, `<Render>` and `<Answer>` as Markdown. */
export function learnMarkdown(text, site = "") {
  return text
    .replace(/<Diagram\s+([\s\S]*?)\/>/g, (_, a) => {
      const d = diagrams[attr(a, "name")]
      if (!d) throw new Error(`unknown diagram ${attr(a, "name")}`)
      const caption = attr(a, "caption")
      return [`${caption ? `${caption}\n\n` : ""}${d.alt}`, "```text", d.text, "```"].join("\n")
    })
    .replace(/<Render\s+([\s\S]*?)\/>/g, (_, a) => {
      const src = attr(a, "src")
      const video = attr(a, "video")
      const caption = attr(a, "caption")
      return [`![${attr(a, "alt") ?? ""}](${site}${src})`, video ? `Video: ${site}${video}` : "", caption ?? ""].filter(Boolean).join("\n\n")
    })
    .replace(/<Answer>\s*([\s\S]*?)\s*<\/Answer>/g, (_, inner) => `**Short answer:** ${inner.trim()}`)
}

const plain = (s) => s
  .replace(/```[\s\S]*?```/g, " ")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/[`*_]/g, "")
  .replace(/\s+/g, " ")
  .trim()

/** Questions and answers from the article's "## Frequently Asked Questions" section (### per question). */
export function faqFromMdx(body) {
  const m = body.match(/^## Frequently Asked Questions\s*$([\s\S]*?)(?=^## |(?![\s\S]))/im)
  if (!m) return []
  return m[1].split(/^### /m).slice(1).map((block) => {
    const [q, ...rest] = block.split("\n")
    return { question: q.trim(), answer: plain(rest.join("\n")) }
  }).filter((f) => f.question && f.answer)
}

/** Steps of a tutorial: the H2 headings inside `<Steps>`, with their first paragraph. */
export function stepsFromMdx(body) {
  const m = body.match(/<Steps>([\s\S]*?)<\/Steps>/)
  if (!m) return []
  return m[1].split(/^## /m).slice(1).map((block) => {
    const [name, ...rest] = block.split("\n")
    const text = plain(rest.join("\n").split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("```") && !p.trim().startsWith("<")) ?? "")
    return { name: name.trim(), text }
  })
}

/**
 * JSON-LD for a Learn article. `fm` is its frontmatter: title, description,
 * kind (tutorial, explainer or comparison), published, updated and keywords.
 */
export function learnJsonLd({ url, fm, body, site, image }) {
  const abs = `${site}${url}`
  const publisher = { "@type": "Organization", name: "Motion SDK", url: site, logo: { "@type": "ImageObject", url: `${site}/apple-touch-icon.png` } }
  const article = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: fm.title,
    description: fm.description,
    url: abs,
    mainEntityOfPage: abs,
    image: `${site}${image}`,
    datePublished: fm.published,
    dateModified: fm.updated ?? fm.published,
    inLanguage: "en",
    keywords: fm.keywords,
    proficiencyLevel: fm.kind === "tutorial" ? "Beginner" : "Expert",
    author: publisher,
    publisher,
    about: { "@type": "SoftwareApplication", name: "Motion SDK", applicationCategory: "DeveloperApplication", operatingSystem: "Web, Linux, macOS, Windows", url: site, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } },
  }
  if (fm.kind === "hub") {
    article["@type"] = "CollectionPage"
    delete article.proficiencyLevel
    article.hasPart = [...body.matchAll(/<Card title="([^"]+)" href="([^"]+)"/g)].map(([, name, href]) => ({ "@type": "TechArticle", name, url: `${site}${href}` }))
  }
  const out = [article]
  const steps = fm.kind === "tutorial" ? stepsFromMdx(body) : []
  if (steps.length) {
    out.push({
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: fm.title,
      description: fm.description,
      image: `${site}${image}`,
      totalTime: fm.time,
      tool: (fm.tools ?? "Node.js 24, motion-sdk CLI").split(/,\s*/).map((name) => ({ "@type": "HowToTool", name })),
      step: steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: s.name, text: s.text || s.name, url: `${abs}#${slug(s.name)}` })),
    })
  }
  const faq = faqFromMdx(body)
  if (faq.length) {
    out.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
    })
  }
  out.push({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Docs", item: `${site}/docs` },
      { "@type": "ListItem", position: 2, name: "Learn", item: `${site}/docs/learn` },
      ...(url === "/docs/learn" ? [] : [{ "@type": "ListItem", position: 3, name: fm.title, item: abs }]),
    ],
  })
  return out
}

/** The heading id fumadocs generates (github-slugger rules for plain ASCII headings). */
export function slug(text) {
  return text.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/\s/g, "-")
}

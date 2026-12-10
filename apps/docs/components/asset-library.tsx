import { libraryIndex, sizeText, sourceText, thumbUrl } from "@/lib/assets.mjs"

type Asset = {
  id: string
  name: string
  category: string
  description: string
  licence: string
  tags: string[]
}

/** One category of the asset library as a grid of thumbnails. */
export function AssetLibrary({ category }: { category: string }) {
  const list: Asset[] = libraryIndex().assets.filter((a: Asset) => a.category === category)
  return (
    <div className="not-prose my-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {list.map((a) => {
        const src = thumbUrl(a)
        return (
          <figure key={a.id} id={a.id.replace("/", "-")} className="overflow-hidden border border-border">
            {src && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={a.name} width={256} height={256} loading="lazy" className="block aspect-square w-full bg-black" />
            )}
            <figcaption className="space-y-1 p-2 text-[12px] leading-snug">
              <code className="block break-all text-[12px]">{a.id}</code>
              <span className="block text-subtle">
                {[sizeText(a), sourceText(a), a.licence].filter(Boolean).join(" · ")}
              </span>
              <span className="block">{a.description}</span>
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}

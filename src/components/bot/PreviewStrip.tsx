import type { PreviewShot } from "../../engine/types";

/** The frames the agent rendered to look at its work. */
export function PreviewStrip({ shots }: { shots: PreviewShot[] }) {
  if (!shots.length) return null;
  return (
    <div className="preview-strip" aria-label="Rendered previews">
      {shots.map((shot, i) => {
        const label = `Frame ${shot.frame} · ${shot.view}`;
        return (
          <figure key={i} title={`${label} · ${shot.width}×${shot.height} seen by the model`}>
            {shot.thumbnail && <img src={shot.thumbnail} alt={`Preview: ${label}`} />}
            <figcaption>{label}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}

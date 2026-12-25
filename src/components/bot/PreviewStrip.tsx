import type { PreviewShot } from "../../engine/types";

const SEEN: Record<NonNullable<PreviewShot["viewer"]>, string> = {
  model: " seen by the model",
  reviewer: " seen by the vision reviewer",
  nobody: " not seen by any model",
};

/** The frames the agent rendered to look at its work. */
export function PreviewStrip({ shots }: { shots: PreviewShot[] }) {
  if (!shots.length) return null;
  return (
    <div className="preview-strip" aria-label="Rendered previews">
      {shots.map((shot, i) => {
        const what = shot.frames?.length ? `Frames ${shot.frames.join(", ")}` : `Frame ${shot.frame}`;
        const label = `${what} · ${shot.view}`;
        return (
          <figure key={i} title={`${label} · ${shot.width}×${shot.height}${shot.viewer ? SEEN[shot.viewer] : ""}`}>
            {shot.thumbnail && <img src={shot.thumbnail} alt={`Preview: ${label}`} />}
            <figcaption>{label}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}

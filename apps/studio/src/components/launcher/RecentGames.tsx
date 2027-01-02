import { useStudio } from "../../store/studio";
import type { RecentGame } from "../../store/recents";
import { isDesktop } from "../../transport";
import { Icon } from "../Icon";
import { ago, thumbnail } from "./starters";
import { Thumb } from "./Thumb";

function origin({ kind }: RecentGame): string {
  if (kind === "sample") return "Starter copy";
  if (kind === "folder") return "From a folder";
  return isDesktop ? "Saved to a folder" : "Your game";
}

export function RecentGames() {
  const recents = useStudio((s) => s.recents);
  const reopen = useStudio((s) => s.openRecent);
  const openFolder = useStudio((s) => s.openFolder);
  const now = Date.now();
  return (
    <section className="ng-section" aria-labelledby="ng-recent">
      <div className="ng-head">
        <h2 className="ng-overline" id="ng-recent">
          Recent games
        </h2>
        <button className="btn btn-ghost" onClick={() => void openFolder()}>
          <Icon name="folder" />
          Open folder
        </button>
      </div>
      {recents.length === 0 ? (
        <p className="recent-empty">No games yet. The ones you create or open show up here.</p>
      ) : (
        <div className="recent-grid">
          {recents.map((game) => (
            <button key={`${game.kind}:${game.id}`} className="recent-card" aria-label={`Reopen ${game.name}`} onClick={() => void reopen(game)}>
              <Thumb src={thumbnail(game.starter)} />
              <span className="recent-body">
                <span className="recent-name">{game.name}</span>
                <span className="recent-meta">
                  {origin(game)} · {ago(game.openedAt, now)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

// The scene templates and sample scenes that are not games, kept one click away.

import { useState } from "react";
import { PROJECT_IDS, loadSeed } from "../../engine/seeds";
import { GAME_TEMPLATES, TEMPLATE_LABELS, type GameTemplate, type Template } from "../../engine/templates";
import { useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { Thumb } from "./Thumb";

export type SceneTemplate = Exclude<Template, GameTemplate>;

const TEMPLATES = (Object.keys(TEMPLATE_LABELS) as Template[]).filter(
  (id): id is SceneTemplate => !(GAME_TEMPLATES as readonly string[]).includes(id),
);

const samples = () =>
  PROJECT_IDS.filter((id) => id !== "empty-studio" && !(GAME_TEMPLATES as readonly string[]).includes(id)).map(
    (id) => loadSeed(id)!.document,
  );

interface Props {
  disabled: boolean;
  onStart(template: SceneTemplate): void;
}

export function SceneShelf({ disabled, onStart }: Props) {
  const open = useStudio((s) => s.openSample);
  const [shown, setShown] = useState(false);
  return (
    <section className="ng-section shelf">
      <button className="btn btn-ghost shelf-toggle" aria-expanded={shown} aria-controls="scene-shelf" onClick={() => setShown(!shown)}>
        <Icon name={shown ? "chevronDown" : "chevronRight"} />
        Scenes and samples
      </button>
      {shown && (
        <div className="shelf-body" id="scene-shelf">
          <div className="shelf-templates">
            <span className="ng-overline">New scene</span>
            {TEMPLATES.map((id) => (
              <button key={id} className="tpl-chip" disabled={disabled} onClick={() => onStart(id)}>
                {TEMPLATE_LABELS[id]}
              </button>
            ))}
          </div>
          <div className="recent-grid">
            {samples().map((doc) => (
              <button key={doc.id} className="recent-card" aria-label={`Open ${doc.name}`} onClick={() => void open(doc.id)}>
                <Thumb src={`/${doc.render_asset}`} />
                <span className="recent-body">
                  <span className="recent-name">{doc.name}</span>
                  <span className="recent-meta">Sample scene</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

import { TEMPLATE_LABELS, type GameTemplate } from "../../engine/templates";
import { STARTERS, thumbnail, type Starter } from "./starters";
import { Thumb } from "./Thumb";

interface Props {
  /** The starter the description points at, once there is one. */
  match: GameTemplate | null;
  disabled: boolean;
  onStart(starter: GameTemplate): void;
}

export function Starters({ match, disabled, onStart }: Props) {
  const card = ({ id, summary, changes }: Starter, lead: boolean) => (
    <button
      key={id}
      className={`starter${lead ? " lead" : ""}${match === id ? " current" : ""}`}
      aria-label={`New ${TEMPLATE_LABELS[id]} game`}
      disabled={disabled}
      onClick={() => onStart(id)}
    >
      <Thumb src={thumbnail(id)} />
      <span className="starter-body">
        <span className="starter-name">
          {TEMPLATE_LABELS[id]}
          {match === id && <span className="starter-tag">Your starter</span>}
        </span>
        <span className="starter-summary">{summary}</span>
        <span className="starter-changes">
          <span className="starter-changes-label">Change</span>
          {changes.map((change) => (
            <span key={change} className="starter-change">
              {change}
            </span>
          ))}
        </span>
      </span>
    </button>
  );
  const [lead, ...rest] = STARTERS;
  return (
    <section className="ng-section" aria-labelledby="ng-starters">
      <h2 className="ng-overline" id="ng-starters">
        Starters
      </h2>
      <div className="starter-grid">
        {card(lead, true)}
        <div className="starter-rows">{rest.map((starter) => card(starter, false))}</div>
      </div>
    </section>
  );
}

import type { ActionMap } from "@motion-sdk/game";
import { usePlay } from "../../play/store";

const KEY_NAMES: Record<string, string> = { Space: "Space", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
const keyName = (code: string) => KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, "");

export function Panels() {
  return (
    <div className="play-panels">
      <InputPanel />
      <PhysicsPanel />
      <EventsPanel />
    </div>
  );
}

function Stick({ actions }: { actions: ActionMap }) {
  const axes = usePlay((s) => s.input?.axes);
  const names = Object.keys(actions.axes);
  if (!names.length) return null;
  const value = (name: string | undefined) => (name ? (axes?.[name] ?? 0) : 0);
  return (
    <div className="stick" aria-label={`Movement ${names.map((n) => `${n} ${value(n).toFixed(1)}`).join(", ")}`}>
      <i style={{ transform: `translate(${value(names[0]) * 18}px, ${value(names[1]) * 18}px)` }} />
    </div>
  );
}

function InputPanel() {
  const actions = usePlay((s) => s.info?.actions);
  const held = usePlay((s) => s.input?.held);
  return (
    <section className="play-panel" aria-label="Input">
      <h3>Input</h3>
      {actions && (
        <div className="input-row">
          <Stick actions={actions} />
          <div className="keys">
            {Object.entries(actions.buttons).map(([name, button]) => (
              <span key={name} className={`key${held?.includes(name) ? " down" : ""}`}>
                <kbd>{keyName(button.keys?.[0] ?? "")}</kbd>
                {button.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function PhysicsPanel() {
  const inspect = usePlay((s) => s.inspect);
  const simMs = usePlay((s) => s.simMs);
  return (
    <section className="play-panel" aria-label="Physics">
      <h3>
        Physics
        <span className="num">{simMs.toFixed(1)} ms</span>
      </h3>
      <div className="inspect">
        {Object.entries(inspect).map(([group, values]) => (
          <dl key={group}>
            <dt className="group">{group}</dt>
            {Object.entries(values).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd className="num">{String(value)}</dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
    </section>
  );
}

function EventsPanel() {
  const log = usePlay((s) => s.log);
  return (
    <section className="play-panel" aria-label="Events">
      <h3>Events</h3>
      <ol className="events">
        {log.length === 0 && <li className="quiet">Nothing yet</li>}
        {log.map((entry) => (
          <li key={entry.id} className={`ev-${entry.type}`}>
            <span className="num">{entry.time.toFixed(1)}s</span>
            <span className="kind">{entry.type}</span>
            <span className="what">{entry.detail}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

import { type Report, type Skill } from "@motion-sdk/game";
import { cancelPlayTest, keepProposal, revertProposal, startPlayTest } from "../../play/agent";
import { usePlay } from "../../play/store";
import { useSnapshot } from "../../store/studio";

const percent = (v: number) => `${Math.round(v * 100)}%`;
const SKILL_LABELS: Record<Skill, string> = { beginner: "Beginner", intermediate: "Intermediate", expert: "Expert" };

const value = (metric: string, v: number) => (metric.startsWith("winRate.") || v < 1 ? percent(v) : v.toFixed(1));

const minutes = (seconds: number) => (seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`);

function WinRates({ before, after }: { before: Report; after: Report | null }) {
  return (
    <table className="rates">
      <caption>Agent win rate by skill</caption>
      <tbody>
        {before.skills.map((s, i) => (
          <tr key={s.skill}>
            <th scope="row">{SKILL_LABELS[s.skill]}</th>
            <td className="bar">
              <i style={{ width: percent((after?.skills[i] ?? s).winRate) }} />
            </td>
            <td className="num">
              {s.wins}/{s.runs}
              {after && (
                <b>
                  {" "}
                  → {after.skills[i]!.wins}/{after.skills[i]!.runs}
                </b>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PlayTestCard() {
  const snapshot = useSnapshot();
  const test = usePlay((s) => s.playtest);
  const { result, frames, kept } = test;
  const run = () => void startPlayTest(snapshot.document);
  const missed = result?.before.goals.filter((g) => !g.ok) ?? [];
  const proposal = result?.proposal;

  return (
    <section className="playtest" aria-label="Agent play-test">
      <h3>Play-test</h3>
      {!test.running && !result && (
        <>
          <p>The agent plays the game headlessly at three skill levels, reports what it finds and proposes one change. Nothing changes until you keep it.</p>
          {test.error && <p className="warn">{test.error}</p>}
          <button className="btn" onClick={run}>
            Play-test
          </button>
        </>
      )}
      {test.running && (
        <>
          <p role="status">
            {test.label}
            {test.total > 0 && ` · ${test.done} of ${test.total}`}
          </p>
          <div className="progress">
            <i style={{ width: `${(test.done / Math.max(1, test.total)) * 100}%` }} />
          </div>
          <button className="btn btn-ghost" onClick={cancelPlayTest}>
            Stop
          </button>
        </>
      )}
      {result && !test.running && (
        <>
          <p className="played">
            Played {result.before.runs} runs, {minutes(result.before.seconds)} of game time.{" "}
            {result.before.replayMatches ? "A replayed run matched exactly." : "A replayed run did not match."}
          </p>
          <WinRates before={result.before} after={result.after} />
          <h4>{missed.length ? "Issues" : "No issues found"}</h4>
          <ul className="issues">
            {missed.map(({ goal, value: v }) => (
              <li key={goal.label}>
                <span>{goal.label}</span>
                <span className="num">{value(goal.metric, v)}</span>
              </li>
            ))}
            {!result.before.winnable && (
              <li>
                <span>No run was won at any skill</span>
              </li>
            )}
          </ul>
          {frames.length > 0 && (
            <div className="evidence">
              {frames.map(({ moment, before, after }) => (
                <figure key={`${moment.seed}-${moment.time}`}>
                  <div>
                    <img src={before} alt={`${moment.label}, current build`} />
                    {after && <img src={after} alt={`${moment.label}, with the change`} />}
                  </div>
                  <figcaption>
                    {moment.label} · {SKILL_LABELS[moment.skill]}, seed {moment.seed}, {moment.time.toFixed(1)} s{after && " · now and with the change"}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {proposal ? (
            <>
              <h4>{kept ? "Kept" : "Proposed change"}</h4>
              <p>
                {proposal.label}: {value(proposal.metric, proposal.before)} → {value(proposal.metric, proposal.after)} over the same runs.
              </p>
              <pre className="diff" aria-label={`Change to ${proposal.file}`}>
                <span className="file">{proposal.file}</span>
                <span className="del">
                  - {proposal.key}: {proposal.from},
                </span>
                <span className="add">
                  + {proposal.key}: {proposal.to},
                </span>
              </pre>
              <div className="actions">
                {kept ? (
                  <button className="btn" onClick={() => void revertProposal()}>
                    Revert
                  </button>
                ) : (
                  <button className="btn btn-primary" onClick={() => void keepProposal()}>
                    Keep changes
                  </button>
                )}
                <button className="btn btn-ghost" onClick={cancelPlayTest}>
                  {kept ? "Close" : "Discard"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p>{missed.length ? "No single tuning change improved this. The issues above are for you to decide." : "Nothing worth changing."}</p>
              <div className="actions">
                <button className="btn" onClick={run}>
                  Run again
                </button>
                <button className="btn btn-ghost" onClick={cancelPlayTest}>
                  Close
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

import { cancelPlayTest, startPlayTest } from "../../play/agent";
import { readTuning, writeTuning, type PlayStats, type Proposal } from "../../play/playtest";
import { usePlay } from "../../play/store";
import { useSnapshot, useStudio } from "../../store/studio";

const percent = (v: number) => `${Math.round(v * 100)}%`;

const STATS: [keyof PlayStats, string, (v: number) => string][] = [
  ["shots", "Shots per point", (v) => v.toFixed(1)],
  ["longest", "Longest rally", (v) => String(v)],
  ["firstFaults", "First serves missed", percent],
  ["doubleFaults", "Double faults", percent],
  ["errors", "Net or out", percent],
];

export function PlayTestCard() {
  const snapshot = useSnapshot();
  const test = usePlay((s) => s.playtest);
  const dispatch = useStudio((s) => s.dispatch);
  const notify = useStudio((s) => s.notify);
  const { result } = test;

  const keep = async (proposal: Proposal) => {
    const script = useStudio.getState().snapshot!.document.scripts.find((s) => s.name === proposal.file);
    if (!script || readTuning(script.source, proposal.key) !== proposal.from) {
      notify(`${proposal.key} changed since the play-test. Run it again.`, "error");
      return cancelPlayTest();
    }
    const source = writeTuning(script.source, proposal.key, proposal.to);
    const error = await dispatch({ type: "UpdateSceneScript", file: proposal.file, source });
    if (error === null) {
      cancelPlayTest();
      notify(`Kept: ${proposal.key} ${proposal.to}`);
    }
  };

  return (
    <section className="playtest" aria-label="Agent play-test">
      <h3>Play-test</h3>
      {!test.running && !result && (
        <>
          <p>The agent plays 30 points, finds what feels off and proposes one tuning change. Nothing changes until you keep it.</p>
          {test.error && <p className="warn">{test.error}</p>}
          <button className="btn" onClick={() => startPlayTest(snapshot.document)}>
            Play-test
          </button>
        </>
      )}
      {test.running && (
        <>
          <p role="status">
            {test.label} · {test.done} of {test.total}
          </p>
          <div className="progress">
            <i style={{ width: `${(test.done / Math.max(1, test.total)) * 100}%` }} />
          </div>
          <button className="btn btn-ghost" onClick={cancelPlayTest}>
            Stop
          </button>
        </>
      )}
      {result && (
        <>
          <dl className="stats">
            {STATS.map(([key, label, format]) => (
              <div key={key} className={result.proposal?.metric === key ? "hot" : ""}>
                <dt>{label}</dt>
                <dd className="num">
                  {format(result.before[key])}
                  {result.after && <b> → {format(result.after[key])}</b>}
                </dd>
              </div>
            ))}
          </dl>
          {result.proposal ? (
            <>
              <p>{result.proposal.reason}</p>
              <code className="change">
                {result.proposal.file}: {result.proposal.key} {result.proposal.from} → {result.proposal.to}
              </code>
              <div className="actions">
                <button className="btn btn-primary" onClick={() => void keep(result.proposal!)}>
                  Keep changes
                </button>
                <button className="btn btn-ghost" onClick={cancelPlayTest}>
                  Discard
                </button>
              </div>
            </>
          ) : (
            <>
              <p>Nothing worth changing in {result.before.points} points.</p>
              <div className="actions">
                <button className="btn" onClick={() => startPlayTest(snapshot.document)}>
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

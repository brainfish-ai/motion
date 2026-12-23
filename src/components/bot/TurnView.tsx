import { Fragment, type ReactNode } from "react";
import type { DiffLine, Turn } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { assetUrl } from "../viewport/appearance";

/** Renders `code` spans in a reply. */
export function Prose({ text }: { text: string }) {
  return (
    <p className="bot-prose">
      {text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>))}
    </p>
  );
}

function diffValue(value: string, added: boolean): ReactNode {
  if (!added) return value;
  if (value.startsWith("[")) {
    return (
      <>
        [<span className="v">{value.slice(1, -1)}</span>]
      </>
    );
  }
  return <span className="v">{value}</span>;
}

export function DiffRow({ line }: { line: DiffLine }) {
  const added = line.sign === "+";
  return (
    <div className={`dl ${added ? "add" : "del"}`}>
      <span className="g">{added ? "+" : "−"}</span>
      <span>
        {"  "}
        {line.fields.map((field, i) => (
          <Fragment key={field.key}>
            {i > 0 && "  "}
            <span className="k">{field.key}</span>: {diffValue(field.value, added)},
          </Fragment>
        ))}
        {line.comment && <span style={{ color: "var(--ink-3)" }}> // {line.comment}</span>}
      </span>
    </div>
  );
}

function VerifyCard({ turn }: { turn: Turn }) {
  const snapshot = useSnapshot();
  const set = useStudio((s) => s.set);
  const asset = snapshot.document.verify_asset;
  const sample = turn.provider === "sample history";
  const passed = turn.verify.passed;
  return (
    <div className="verify-card">
      <div className="verify-split">
        <button className="verify-grid" title="Open the 4-view sheet" onClick={() => set({ modal: "fourview" })}>
          {asset ? (
            <img src={assetUrl(asset)} alt="4-view verification render sheet" />
          ) : (
            <span className="verify-none">No 4-view sheet for this scene</span>
          )}
          <span className="vg-line-v" />
          <span className="vg-line-h" />
          <span className="vg-label q-tl">Front</span>
          <span className="vg-label q-tr">Side</span>
          <span className="vg-label q-bl">Top</span>
          <span className="vg-label q-br">Detail</span>
        </button>
        <div className="verify-checks">
          <div>
            <div className="vc-title">Verification</div>
            <div className="vc-list">
              {turn.verify.checks.map((c) => (
                <div className="vc-row" key={c.label}>
                  <span>{c.label}</span>
                  <span className={c.tone}>{c.value}</span>
                </div>
              ))}
            </div>
          </div>
          <div className={`vc-summary${passed ? "" : " failed"}`}>
            <Icon name={passed ? "checkCircle" : "close"} />
            <span style={{ whiteSpace: "nowrap" }}>
              {!passed ? "Scene checks failed" : sample ? "All 4 views passed" : "All checks passed"}
            </span>
          </div>
        </div>
      </div>
      <div className="verify-foot">
        <span>{sample ? turn.verify_source : `${turn.verify_source} · sample sheet`}</span>
        <span className={passed ? "pass" : "fail"}>
          <Icon name={passed ? "checkCircle" : "close"} />
          {passed ? "Geometry OK" : "Needs work"}
        </span>
      </div>
    </div>
  );
}

function DiffCard({ turn }: { turn: Turn }) {
  const snapshot = useSnapshot();
  const dispatch = useStudio((s) => s.dispatch);
  const notify = useStudio((s) => s.notify);
  const revertible = turn.status === "applied" && turn.branch === snapshot.branch;

  const branch = async () => {
    const base = `${snapshot.branch}-alt`;
    let name = base;
    for (let i = 2; snapshot.branches.includes(name); i++) name = `${base}${i}`;
    await dispatch({ type: "CreateBranch", name });
    if (useStudio.getState().snapshot?.branch === name) notify(`Now on new branch ${name}`);
  };

  return (
    <div className="diff-card">
      <div className="diff-head">
        <span className="diff-file">
          <Icon name="fileCode" style={{ color: "var(--ink-3)" }} />
          <strong>{turn.file}</strong>
          <span style={{ color: "var(--ink-4)" }}>
            · +{turn.added} −{turn.removed}
          </span>
          {turn.status !== "applied" && <span className="turn-state">{turn.status}</span>}
        </span>
        <div className="diff-actions">
          <button
            className="btn btn-subtle"
            disabled={!revertible}
            title={revertible ? "Undo this bot turn" : `Turn is ${turn.status} on ${turn.branch}`}
            onClick={() => dispatch({ type: "RevertTurn", turn_id: turn.id })}
          >
            <Icon name="undo" />
            Revert
          </button>
          <button className="btn btn-subtle" title="Continue on a new branch" onClick={branch}>
            <Icon name="branch" />
            Branch
          </button>
        </div>
      </div>
      <div className="diff-body">
        {turn.diff.map((line, i) => (
          <DiffRow key={i} line={line} />
        ))}
      </div>
    </div>
  );
}

export function TurnView({ turn, latest }: { turn: Turn; latest: boolean }) {
  const expanded = useStudio((s) => s.expandedTurn === turn.id);
  const set = useStudio((s) => s.set);
  const rejected = turn.status === "rejected";
  const ops = turn.ops.length;
  return (
    <>
      <div className="msg-user">{turn.prompt}</div>
      <div className="msg-bot" data-turn={turn.id}>
        <button
          className="trace-row"
          aria-expanded={expanded}
          onClick={() => set({ expandedTurn: expanded ? null : turn.id })}
        >
          <span className="trace-left">
            <Icon name={expanded ? "chevronDown" : "chevronRight"} style={{ color: "var(--ink-3)" }} />
            <span>
              {ops} {ops === 1 ? "op" : "ops"} {rejected ? "discarded" : "applied"}
            </span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span className="num">{turn.duration_ms} ms</span>
          </span>
          {rejected ? (
            <span className="trace-fail">
              <Icon name="close" />
              Rejected
            </span>
          ) : ops === 0 ? (
            <span style={{ color: "var(--ink-3)" }}>No changes</span>
          ) : (
            <span className="trace-ok">
              <Icon name="check" />
              Verified · {turn.verify.clips} clips
            </span>
          )}
        </button>
        {expanded && (
          <ol className="trace-ops">
            {turn.ops.map((op, i) => (
              <li key={i}>{op}</li>
            ))}
            <li className="meta">
              {turn.provider} · branch {turn.branch}
            </li>
          </ol>
        )}
        <Prose text={turn.reply} />
        {latest && ops > 0 && <VerifyCard turn={turn} />}
        {turn.diff.length > 0 && !rejected && <DiffCard turn={turn} />}
      </div>
    </>
  );
}

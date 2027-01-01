import { liveText, liveThinking, toolLabel, type LiveTurn } from "../../agent/stream";
import { useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { PreviewStrip } from "./PreviewStrip";
import { ThinkingBlock } from "./ThinkingBlock";
import { Prose } from "./TurnView";

/** A turn while it runs: its reasoning, tool steps and reply as they arrive. */
export function LiveTurnView({ live }: { live: LiveTurn }) {
  const briefMs = useStudio((s) => s.routing.harness.thinking.brief_ms);
  const thinking = liveThinking(live, performance.now());
  const tools = live.steps.flatMap((s) => s.tools.map((tool) => ({ ...tool, key: `${s.step}:${tool.id}:${tool.name}` })));
  const text = liveText(live);
  return (
    <>
      <div className="msg-user">{live.prompt}</div>
      <div className="msg-bot live-turn">
        {thinking.text && <ThinkingBlock text={thinking.text} ms={thinking.ms} active={thinking.active} briefMs={briefMs} />}
        {tools.length > 0 && (
          <ol className="live-tools">
            {tools.map((tool, i) => (
              <li key={`${tool.key}:${i}`} className={tool.status}>
                {tool.status === "running" ? (
                  <span className="live-dot" />
                ) : (
                  <Icon name={tool.status === "ok" ? "check" : "close"} />
                )}
                <span>{toolLabel(tool.name)}</span>
                {tool.summary && <span className="meta">{tool.summary}</span>}
              </li>
            ))}
          </ol>
        )}
        <PreviewStrip shots={tools.flatMap((t) => (t.preview ? [t.preview] : []))} />
        {text && <Prose text={text} />}
        <div className="trace-row" role="status">
          <span className="trace-left">
            <span className="live-dot" />
            Working on it…
          </span>
        </div>
      </div>
    </>
  );
}

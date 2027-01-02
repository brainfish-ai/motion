import { ChatRail } from "../bot/ChatRail";
import { CodeEditor } from "./CodeEditor";

export function CodeWorkspace() {
  return (
    <div className="scope scope-code">
      <main className="code-body-split">
        <CodeEditor />
        <div className="scope scope-bot">
          <ChatRail />
        </div>
      </main>
    </div>
  );
}

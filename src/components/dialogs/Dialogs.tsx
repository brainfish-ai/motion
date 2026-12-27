import { useRef, useState, type ReactNode } from "react";
import { verify } from "../../engine/verify";
import { useSnapshot, useStudio } from "../../store/studio";
import { transport } from "../../transport";
import type { ExportFormat } from "../../transport/types";
import { Icon } from "../Icon";
import { useModalLayer } from "../useModalLayer";
import { assetUrl } from "../viewport/appearance";
import { VideoExport } from "./VideoExport";

interface DialogProps {
  title: string;
  wide?: boolean;
  /** A stray click outside must not throw away long-running work. */
  keep?: boolean;
  children: ReactNode;
}

function Dialog({ title, wide, keep, children }: DialogProps) {
  const set = useStudio((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => set({ modal: null });
  useModalLayer(ref, close);
  return (
    <div className="scrim" onPointerDown={(e) => !keep && e.target === e.currentTarget && close()}>
      <div className={`dialog${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="dialog-head">
          {title}
          <button className="btn btn-ghost btn-icon" aria-label="Close" onClick={close}>
            <Icon name="close" size="sm" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

const FORMATS: { id: ExportFormat; title: string; detail: string; ready: boolean }[] = [
  { id: "ts", title: "TypeScript bundle", detail: "Every scene script in one .ts file", ready: true },
  { id: "glb", title: "GLB", detail: "Binary glTF mesh and materials", ready: false },
  { id: "usd", title: "USD", detail: "Universal Scene Description stage", ready: false },
];

export function ExportDialog() {
  const snapshot = useSnapshot();
  const notify = useStudio((s) => s.notify);
  const set = useStudio((s) => s.set);
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);

  const run = async (format: ExportFormat) => {
    setBusy(true);
    try {
      notify(await transport.exportBundle(format));
      set({ modal: null });
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
    setBusy(false);
  };

  return (
    <Dialog title={`Export ${snapshot.document.id}`} keep={rendering}>
      {FORMATS.map((f) => (
        <button key={f.id} className="export-row" disabled={!f.ready || busy} onClick={() => run(f.id)}>
          <Icon name={f.id === "ts" ? "fileCode" : "cube"} />
          <span className="grow">
            <strong>{f.title}</strong>
            <small>{f.detail}</small>
          </span>
          <span className="tag">{f.ready ? "Export" : "Not in this build"}</span>
        </button>
      ))}
      <VideoExport onRendering={setRendering} />
      <p className="dialog-note">GLB and USD are not in this build. Exports never contain API keys.</p>
    </Dialog>
  );
}

export function FourViewDialog() {
  const { document: doc } = useSnapshot();
  const report = verify(doc);
  return (
    <Dialog title={doc.verify_asset ? "4-View verification" : "Scene rules"} wide>
      {doc.verify_asset && (
        <>
          <div className="fourview-frame">
            <img src={assetUrl(doc.verify_asset)} alt="Front, side, top and perspective views of the sample" />
          </div>
          <p className="dialog-note">Reference, not updated. The rule checks below run on the current scene.</p>
        </>
      )}
      <ul className="check-list">
        {report.checks.map((check) => (
          <li key={check.label} className={check.tone === "fail" ? "failed" : ""}>
            <Icon name={check.tone === "fail" ? "close" : "check"} />
            <span>{check.label}</span>
            <span className="mono">{check.value}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

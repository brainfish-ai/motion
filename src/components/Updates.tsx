import { progressLabel, useUpdater, type InstallState } from "../app/updater";
import { useStudio } from "../store/studio";

function Progress({ install }: { install: InstallState }) {
  if (install.phase === "installing")
    return <div className="update-note">Installing. Motion Studio will restart.</div>;
  if (install.phase !== "downloading") return <div className="update-note error">{install.message}</div>;
  return (
    <div className="update-progress">
      <progress
        aria-label="Download progress"
        value={install.total ? install.received : undefined}
        max={install.total ?? undefined}
      />
      <span className="mono">{progressLabel(install)}</span>
    </div>
  );
}

function InstallButton({ failed }: { failed: boolean }) {
  const install = useUpdater((s) => s.installUpdate);
  return (
    <button className="btn btn-primary" onClick={() => void install()}>
      {failed ? "Try again" : "Update and restart"}
    </button>
  );
}

/** Shown when a new version turns up. It never takes focus or blocks the app. */
export function UpdateBanner({ place }: { place: "launcher" | "workspace" }) {
  const result = useUpdater((s) => s.result);
  const install = useUpdater((s) => s.install);
  const dismissed = useUpdater((s) => s.dismissed);
  const later = useUpdater((s) => s.later);
  const turnRunning = useStudio((s) => s.busy);
  if (dismissed || result?.status !== "available") return null;

  const working = install?.phase === "downloading" || install?.phase === "installing";
  const installed = install?.phase === "restart-needed";
  const actionable = !result.cannotInstall && !working && !installed;
  const title = installed
    ? `Motion Studio ${result.version} is installed`
    : working
      ? `Updating to Motion Studio ${result.version}`
      : `Motion Studio ${result.version} is available`;
  return (
    <aside className={`update-banner ${place}`} role="status" aria-label="Software update">
      <strong>{title}</strong>
      {!install && <div className="update-note">{result.cannotInstall ?? `You have v${__APP_VERSION__}.`}</div>}
      {!install && result.notes && result.notes !== `Motion Studio ${result.version}` && (
        <div className="update-note clamp">{result.notes}</div>
      )}
      {install && <Progress install={install} />}
      {actionable && turnRunning && <div className="update-note">Restarting stops the running turn.</div>}
      {!working && (
        <div className="update-actions">
          <button className="btn btn-ghost" onClick={later}>
            Later
          </button>
          {actionable && <InstallButton failed={install?.phase === "failed"} />}
        </div>
      )}
    </aside>
  );
}

function releaseDate(date: string | null): string {
  const parsed = new Date(date ?? "");
  return Number.isNaN(parsed.getTime()) ? "" : ` Released ${parsed.toLocaleDateString(undefined, { dateStyle: "medium" })}.`;
}

/** The version row in settings, with a manual check. */
export function UpdateSettings() {
  const supported = useUpdater((s) => s.supported);
  const checking = useUpdater((s) => s.checking);
  const result = useUpdater((s) => s.result);
  const install = useUpdater((s) => s.install);
  const check = useUpdater((s) => s.checkNow);

  let status = supported ? "Nothing is installed until you choose to update." : "Updates run in the desktop app.";
  if (checking) status = "Checking for updates…";
  else if (result?.status === "up-to-date") status = "You are up to date.";
  else if (result?.status === "available" && install?.phase === "restart-needed")
    status = `Version ${result.version} is installed.`;
  else if (result?.status === "available")
    status = `Version ${result.version} is available.${releaseDate(result.date)} ${result.cannotInstall ?? ""}`;
  else if (result) status = result.message;

  const available = result?.status === "available" && !result.cannotInstall;
  const locked = install?.phase === "downloading" || install?.phase === "installing" || install?.phase === "restart-needed";
  return (
    <div className="detail-panel fit">
      <div className="field full verify-row">
        <div className="update-summary" aria-live="polite">
          <div className="verify-title">
            Motion Studio <span className="mono">v{__APP_VERSION__}</span>
          </div>
          <div className="verify-sub">{status}</div>
          {result?.status === "available" && result.notes && result.notes !== `Motion Studio ${result.version}` && (
            <div className="verify-sub update-note clamp">{result.notes}</div>
          )}
          {install && <Progress install={install} />}
        </div>
        <div className="update-actions">
          {!locked && (
            <button className="btn" disabled={!supported || checking} onClick={() => void check()}>
              Check for updates
            </button>
          )}
          {available && !locked && <InstallButton failed={install?.phase === "failed"} />}
        </div>
      </div>
    </div>
  );
}

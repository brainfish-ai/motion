/**
 * The sign-in page shown before the redirect to GitHub when sign-in capture is
 * on: who is connecting, what the server keeps, and an UNTICKED checkbox for
 * product emails. Static HTML with inline CSS, no scripts, so it needs no
 * assets and a strict CSP. The sealed token in the form carries the OAuth
 * request through (the server keeps no state).
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface ConsentPageOptions {
  /** The client's registered name (untrusted: escaped and truncated). */
  clientName?: string;
  /** Host the client's redirect URI points at, shown so a lookalike client is visible. */
  returnsTo?: string;
  /** Form action. */
  action: string;
  /** The sealed OAuth request, echoed back by the form. */
  token: string;
}

export function consentPage(o: ConsentPageOptions): string {
  const client = esc((o.clientName ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60) || "An MCP client");
  const returns = o.returnsTo ? `<p class="meta">After sign-in you return to <code>${esc(o.returnsTo.slice(0, 80))}</code>.</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in to Motion SDK</title>
<style>
:root{color-scheme:light dark;--bg:#fafafa;--card:#fff;--fg:#171717;--sub:#737373;--border:#e5e5e5;--blue:#006bff}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--card:#141414;--fg:#ededed;--sub:#a3a3a3;--border:#292929;--blue:#73acff}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--border);border-radius:12px;padding:28px}
.logo{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px}
.logo svg{width:28px;height:28px;flex:none}
.mark{fill:var(--fg)}.trail{fill:var(--fg);fill-opacity:.55}
h1{font-size:20px;line-height:1.3;margin:22px 0 6px;font-weight:600}
p{margin:0 0 14px;color:var(--sub)}
.meta{font-size:13px}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--fg)}
label.opt{display:flex;gap:10px;align-items:flex-start;margin:20px 0 14px;padding:12px 14px;border:1px solid var(--border);border-radius:8px;cursor:pointer;color:var(--fg)}
label.opt input{margin:3px 0 0;width:16px;height:16px;accent-color:var(--blue);flex:none}
label.opt small{display:block;color:var(--sub);font-size:13px}
button{width:100%;padding:11px 16px;border:1px solid var(--fg);border-radius:8px;background:var(--fg);color:var(--bg);font:inherit;font-weight:600;cursor:pointer}
button:hover{opacity:.88}button:focus-visible,label.opt:focus-within{outline:2px solid var(--blue);outline-offset:2px}
.notice{margin:16px 0 0;font-size:12.5px;line-height:1.5;color:var(--sub)}
</style>
</head>
<body>
<main>
<div class="logo"><svg viewBox="0 0 32 32" aria-hidden="true"><path class="trail" d="M2 16 L17 7 V25 Z"/><circle class="mark" cx="20.5" cy="16" r="8.5"/></svg>Motion SDK</div>
<h1>${client} wants to connect to Motion SDK</h1>
<p>Sign in with GitHub to use the docs, examples and validation tools over MCP.</p>
${returns}
<form method="post" action="${esc(o.action)}">
<input type="hidden" name="s" value="${esc(o.token)}">
<label class="opt"><input type="checkbox" name="optin" value="1"><span>Email me Motion SDK updates<small>Release notes and new features. Unsubscribe any time.</small></span></label>
<button type="submit">Continue with GitHub</button>
</form>
<p class="notice">We keep your GitHub username, name and verified primary email (GitHub will ask to share it, read-only), and note which tools you use, to run and improve this server. We only email you updates if you tick the box.</p>
</main>
</body>
</html>`;
}

/** CSP for the page: no scripts, inline styles only, form posts to this site and on to GitHub. */
export function consentCsp(githubOrigin: string): string {
  return `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${githubOrigin}; base-uri 'none'; frame-ancestors 'none'`;
}

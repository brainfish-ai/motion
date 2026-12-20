//! `motion-sdk worker`: JSON-RPC over stdio, driven as an MCP server would.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{json, Value};

struct Worker {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
    id: u64,
}

impl Worker {
    fn start(dir: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
            .args(["worker", "--cpu"])
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("run motion-sdk worker");
        let stdin = child.stdin.take();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Self {
            child,
            stdin,
            stdout,
            id: 0,
        }
    }

    fn send(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let line = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{line}").unwrap();
        stdin.flush().unwrap();
        let mut reply = String::new();
        self.stdout.read_line(&mut reply).unwrap();
        let reply: Value = serde_json::from_str(&reply).expect("one JSON line per reply");
        assert_eq!(reply["id"], self.id);
        reply
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("motion-sdk-worker-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn worker_speaks_json_rpc_and_exits_with_stdin() {
    let dir = scratch("rpc");
    let mut w = Worker::start(&dir);
    let hello = w.send("hello", json!({}));
    assert_eq!(hello["result"]["mode"], "cpu", "{hello}");

    // Scene files are prepared like the CLI's: svg.src files are inlined
    // relative to the scene (or `base` for inline documents).
    std::fs::write(
        dir.join("dot.svg"),
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#f00"/></svg>"##,
    )
    .unwrap();
    let scene = json!({"nodes": {"dot": {"svg": {"src": "dot.svg"}}}});
    let r = w.send("open", json!({"scene": scene, "base": dir}));
    assert_eq!(r["result"]["ok"], true, "{r}");
    let missing = json!({"nodes": {"dot": {"svg": {"src": "missing.svg"}}}});
    let r = w.send(
        "open",
        json!({"session": "b", "scene": missing, "base": dir}),
    );
    assert_eq!(r["error"]["code"], -32602, "{r}");
    assert!(r["error"]["message"]
        .as_str()
        .unwrap()
        .contains("missing.svg"));

    // verify answers as `motion-sdk verify --json` does.
    let case = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/verify/ball-hits-wall");
    let cli = Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .arg("verify")
        .arg(case.join("wrong.json"))
        .arg(case.join("checks.json"))
        .arg("--json")
        .output()
        .unwrap();
    let want: Value = serde_json::from_slice(&cli.stdout).unwrap();
    let checks = std::fs::read_to_string(case.join("checks.json")).unwrap();
    let r = w.send(
        "verify",
        json!({"session": "v", "path": case.join("wrong.json"), "checks": checks}),
    );
    assert_eq!(r["result"]["report"], want);
    assert_eq!(r["result"]["ok"], false);

    // Closing stdin ends the worker cleanly.
    drop(w.stdin.take());
    let status = w.child.wait().unwrap();
    assert!(status.success(), "{status}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn shutdown_answers_then_exits() {
    let dir = scratch("shutdown");
    let mut w = Worker::start(&dir);
    let r = w.send("shutdown", json!({}));
    assert_eq!(r["result"]["ok"], true);
    assert!(w.child.wait().unwrap().success());
    let _ = std::fs::remove_dir_all(&dir);
}

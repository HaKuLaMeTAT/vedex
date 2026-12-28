use serde_json::Value;
use std::{collections::HashMap, path::PathBuf, time::{Duration, Instant}};
use tauri::{Manager, WebviewWindow};
use tokio::sync::Mutex;
use verre_agent_api::process::{private_output, SpawnSpec};

struct Job {
    session: String,
    document: String,
    created: Instant,
    completed: bool,
}

#[derive(Default)]
pub(super) struct Bridge(Mutex<HashMap<String, Job>>);

type Reply = Result<Value, &'static str>;

async fn run(args: &[&str], body: &str) -> Reply {
    let home = std::env::var_os("NEON_BRIDGE_HOME").map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(|p| PathBuf::from(p)
            .join("Documents/Codex/2026-12-18/new-chat-6/outputs/NeonBridge")))
        .ok_or("setup")?;
    let exe = home.join("neon-bridge.exe");
    if !exe.is_absolute() || !exe.is_file() {
        return Err("setup");
    }
    let mut spec = SpawnSpec::new(exe);
    spec.cwd = Some(home);
    spec.args = args.iter().map(Into::into).collect();
    let (exit, bytes) = tokio::time::timeout(Duration::from_secs(8),
        private_output(spec, body.as_bytes(), 800_000)).await
        .map_err(|_| "timeout")?.map_err(|_| "offline")?;
    if !exit.success() && exit.code() != Some(2) {
        return Err("offline");
    }
    let reply: Value = serde_json::from_slice(&bytes).map_err(|_| "protocol")?;
    if let Some(message) = reply["error"].as_str() {
        return Err(if message.contains("队列已满") {"full"}
            else if message.contains("重复任务") {"busy"}
            else if args[0] == "cancel" {"claimed"}
            else if args[0] == "result" {"failed"}
            else {"protocol"});
    }
    if !exit.success() {
        return Err("protocol");
    }
    Ok(reply)
}

async fn probe() -> Reply {
    let info = run(&["status"], "").await?;
    if info["protocol"] != 4 {
        return Err("protocol");
    }
    if info["paused"] == true {
        return Err("paused");
    }
    if info["count"].as_u64().ok_or("protocol")? >= 16 {
        return Err("full");
    }
    Ok(info)
}

#[tauri::command]
pub(super) async fn neon_bridge(
    window: WebviewWindow,
    op: String,
    id: Option<String>,
    session: Option<String>,
    body: Option<String>,
) -> Reply {
    super::require_local_window(&window).map_err(|_| "local")?;
    let bridge = window.try_state::<Bridge>().ok_or("local")?;
    let mut jobs = bridge.0.lock().await;
    jobs.retain(|_, j| j.created.elapsed().as_secs() < 3600);
    let id = id.as_deref().unwrap_or_default();
    match op.as_str() {
        "probe" => probe().await,
        "status" | "result" | "cancel" => {
            let job = jobs.get_mut(id).ok_or("missing")?;
            let reply = run(&[&op, id], "").await?;
            if op == "result" && reply["text"].is_string() {
                job.completed = true;
            }
            if op == "cancel" && !job.completed {
                jobs.remove(id);
            }
            Ok(reply)
        }
        "submit" | "continue" | "recover" => {
            let session = session.ok_or("protocol")?;
            if !matches!(session.as_str(), "polish" | "document" | "report" | "summary" | "presentation" | "communication") {
                return Err("protocol");
            }
            let body = body.ok_or("protocol")?;
            if body.trim().is_empty() || body.encode_utf16().count() > 100_000 {
                return Err("length");
            }
            let (flag, document) = if op == "submit" {
                if session == "polish" {
                    ("--auto", String::new())
                } else {
                    ("--document", uuid::Uuid::new_v4().simple().to_string())
                }
            } else {
                let prev = jobs.get(id).ok_or("missing")?;
                if prev.session != session || prev.document.is_empty() || prev.completed != (op == "continue") {
                    return Err("missing");
                }
                (if op == "recover" { "--recover" } else { "--continue" }, prev.document.clone())
            };
            probe().await?;
            let mut args = vec!["submit", "--session", &session, flag];
            if !document.is_empty() {
                args.push(&document);
            }
            let reply = run(&args, &body).await.map_err(|e| match e {
                "full" | "busy" => e,
                _ => "unknown",
            })?;
            let next = reply["id"].as_str().filter(|s| s.len() == 32 && s.bytes().all(|c|c.is_ascii_hexdigit())).ok_or("unknown")?;
            if op != "submit" {
                jobs.remove(id);
            }
            jobs.insert(next.to_owned(), Job { session, document, created: Instant::now(), completed: false });
            Ok(reply)
        }
        _=> Err("protocol")
    }
}

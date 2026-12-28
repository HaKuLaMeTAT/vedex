use super::*;
use serde_json::{json, Value};

fn tool(request: &InteractionRequest) -> Option<&McpApproval> {
    let RequestBody::Permission { options } = &request.body else { return None };
    if !request.blocking || request.resolution.is_some()
        || !options.iter().any(|o| o.id == "codex.mcp.once" && o.kind == PermissionOptionKind::AllowOnce)
    {
        return None;
    }
    request.mcp.as_ref()
}

fn server_reply(token: &str) -> RequestResolution {
    RequestResolution::Selected { option_id: format!("codex.mcp.server:{token}") }
}

impl Thread {
    pub(super) async fn apply_mcp_grant(&self, generation: u64, request: &InteractionRequest) -> bool {
        let Some(mcp) = tool(request) else { return false };
        let Some(core) = self.core.upgrade() else { return false };
        let Some(lock) = core.mcp_grants.get() else { return false };
        let _guard = lock.lock().await;
        let session = {
            let state = self.state.lock().unwrap();
            if state.summary.agent_id != "codex" || state.generation != generation
                || !(state.mcp_grants.contains(&mcp.server)
                    || core.home.read_state(|s| s.codex_mcp_grants.contains(&mcp.server)))
            {
                return false;
            }
            state.session.clone()
        };
        let Some(session) = session else { return false };
        // Codex emits the resolved item. A failed response leaves the original approval visible.
        session.respond(&request.request_id, server_reply(&mcp.token)).await.is_ok()
    }
}

impl Core {
    /// Only the embedded desktop host enables this policy. A standalone server never inherits it.
    pub fn enable_mcp_grants(&self) {
        self.mcp_grants.get_or_init(Default::default);
    }

    pub async fn mcp_grants(&self, op: &str, thread_id: Option<&str>, server: Option<&str>,
        token: Option<&str>) -> Result<Value> {
        let lock = self.mcp_grants.get().ok_or_else(|| bad_request("Desktop unavailable"))?;
        let _guard = lock.lock().await;
        if op == "list" {
            let mut grants = self.home.read_state(|s| s.codex_mcp_grants.iter()
                .map(|name| json!({"server": name})).collect::<Vec<_>>());
            for thread in self.sessions.snapshot() {
                let state = thread.state.lock().unwrap();
                for name in &state.mcp_grants {
                    grants.push(json!({"server": name, "threadId": state.summary.id, "title": state.summary.title}));
                }
            }
            return Ok(json!(grants));
        }
        let server = server.filter(|s| !s.trim().is_empty()).ok_or_else(|| bad_request("Missing server"))?;
        if op == "revoke" {
            if let Some(id) = thread_id {
                if let Some(thread) = self.sessions.get(id) {
                    thread.state.lock().unwrap().mcp_grants.remove(server);
                }
            } else {
                self.home.change_state(|s| s.codex_mcp_grants.remove(server))?;
            }
            return Ok(Value::Null);
        }
        if !matches!(op, "session" | "always") {
            return Err(bad_request("Unknown grant scope"));
        }
        let thread = thread_id.and_then(|id| self.sessions.get(id))
            .ok_or_else(|| not_found("Missing session"))?;
        let (session, generation, request, others) = {
            let state = thread.state.lock().unwrap();
            if state.summary.agent_id != "codex" {
                return Err(bad_request("Expected Codex"));
            }
            let mut requests = state.pending.values().filter_map(|index| {
                let ItemKind::Request(request) = &state.items[*index].kind else { return None };
                let mcp = tool(request)?;
                (mcp.server == server).then_some((request.request_id.clone(), mcp.token.clone()))
            }).collect::<Vec<_>>();
            let index = requests.iter().position(|(_, key)| Some(key.as_str()) == token)
                .ok_or_else(|| not_found("Approval expired"))?;
            let request = requests.swap_remove(index);
            (state.session.clone().ok_or_else(|| not_found("Session closed"))?, state.generation, request, requests)
        };
        // Use only one-shot protocol replies so revocation takes effect on the next tool call.
        session.respond(&request.0, server_reply(&request.1)).await?;
        if op == "always" {
            self.home.change_state(|s| s.codex_mcp_grants.insert(server.to_owned()))?;
        } else {
            let mut state = thread.state.lock().unwrap();
            if state.generation != generation {
                return Err(not_found("Session closed"));
            }
            state.mcp_grants.insert(server.to_owned());
        }
        for (id, token) in others {
            let _ = session.respond(&id, server_reply(&token)).await;
        }
        Ok(Value::Null)
    }
}

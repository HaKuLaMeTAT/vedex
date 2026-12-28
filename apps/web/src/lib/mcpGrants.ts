import { getDesktopChrome } from "./desktopChrome";

export type McpGrant = { server: string; threadId?: string; title?: string };

export function canGrantMcp() {
  return getDesktopChrome().embeddedCore && !!window.__TAURI_INTERNALS__?.invoke;
}

export async function mcpGrants(op: "list" | "session" | "always" | "revoke", grant?: McpGrant, token?: string) {
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke || !canGrantMcp()) throw new Error("Local desktop required");
  return await invoke("mcp_grants", { op, server: grant?.server, threadId: grant?.threadId, token }) as McpGrant[];
}

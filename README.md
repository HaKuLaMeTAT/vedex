# Vedex

[简体中文](docs/readme/README.zh-CN.md) · [Windows build guide](docs/windows-r3.md) · [Upstream Verre](https://github.com/EveningStudy/verre)

Vedex is a Windows desktop client for Codex and DeepSeek Harness (DSH). Keep conversations from both agents in one project, revisit history, edit drafts and schedule recurring work. Vedex uses the agents installed on your computer and their existing sign-ins. Each provider handles its own model requests.

**Version 1.0.0** starts Vedex’s independent release series. Earlier R numbers identify historical builds.

## Install or upgrade

1. Install the WebView2 runtime on Windows x64. Set up and sign in to Codex CLI or DSH locally.
2. Extract `Vedex-1.0.0-portable-x64.zip` to a writable folder and run `Vedex.exe`. Check **Settings → Agents** to confirm that your agent is available.
3. Open **Settings → About** and verify that the version reads `1.0.0`.

To upgrade, quit the previous app from the tray and extract the new package into the same folder. Keep any existing `computer-host` and `browser-host` directories. If you move the app, update shortcuts, login entries and host paths.

Vedex uses `%USERPROFILE%\.verre` by default. Set `VERRE_HOME` before launch to choose another directory. Back up this directory before upgrading. When switching from Verre, quit Verre first so two clients cannot write the same preferences or run scheduled tasks twice. The agents manage their own native history.

## Everyday use

| Task | Where to start |
| --- | --- |
| Organize projects | Move a project up or down in its menu to save the order, or restore sorting by recent activity. Pinned conversations stay in their original group. |
| Find a conversation | Use the search button at the bottom of the sidebar. Review or restore archived conversations in **Settings → Threads**. |
| Change model or access | Speed, model and reasoning stay in the composer. Open **More options** for access, approvals and writing modes. Hover to inspect elevated permissions. |
| Edit a message | Press **Alt+Enter** for a line break. Press **Esc** to put aside a Codex question dialog without losing answers. |
| Ask a side question | Use `/btw`. Each thread accepts one side question at a time. If it fails, Vedex restores it only when the side draft is empty. |
| Check usage | The Codex cache rate is the share of input tokens served from cache across the conversation. Hover for the latest request. DSH can show the available balance. |

New Codex quick chats start under `%USERPROFILE%\Documents\Codex\YYYY-MM-DD\new-chat`. Later chats that day use numbered suffixes. DSH quick chats share `%USERPROFILE%\Documents\DeepSeek`. Project conversations keep the directory you selected.

**Check the rollback scope before editing an earlier prompt.** Rolling back can remove that turn and later messages. Changes to files on disk remain.

## Write with Neon

Install a Neon Bridge that supports protocol 4, open the Neon side panel in Chrome and enable Neon writing in **Settings → Threads**. For a custom installation, set `NEON_BRIDGE_HOME` before launching Vedex.

Use the pen at the bottom of the sidebar to type text or import a selection or draft. Pick a purpose and style, add instructions and expand the full preview. Submitting sends **unredacted text** to the current personal Gemini account. Check that you have permission to share the material first.

Compare or copy the result. Only imported text can replace chat content, and replacement requires confirmation. The revised draft stays unsent.

## Schedule work

Open the clock at the bottom of the sidebar and create a task. Choose a single run, daily, weekdays, weekly or a fixed interval in minutes. Times are local. Each run can start a new conversation, continue a dedicated task conversation or use an existing resumable one.

Keep Vedex running, including in the tray. Missed runs are skipped. A busy conversation or one waiting for input skips that run. An unavailable target records a failure. From the task list you can pause a task, run it now or review its history. Normal approvals apply. Prompts are stored in plain text in `schedules.json` in the data directory. Keep secrets out of prompts.

## MCP permissions and optional hosts

A Codex approval card can authorize an entire MCP server for the current connection or remember the grant. Persistent grants match the server name across projects and restarts. They include future tools on that server, including tools that write or delete data. Review and revoke grants in **Settings → Threads → MCP permissions**. Per-tool approvals remain separate.

For desktop or browser control, extract the relevant host next to `Vedex.exe`. Enable it under **Settings → Agents → Codex → Extra arguments** and save. Newly started Codex processes pick up the change.

- **Computer Use** needs `computer-host`. Check that `runtime.txt` points to the local Codex resources. Authorized tools can capture windows and use the keyboard and mouse.
- **Edge and Chrome** share `browser-host`. Install Node.js and the selected browser. Each runs in isolation without reusing personal sign-ins.

## Interface and performance in 1.0.0

Conversation titles wrap in the sidebar. Projects use icons. The conversation header identifies the agent, while replies show the time. Settings, Neon, schedules and dialogs follow the active theme, including existing custom palettes.

Long conversations open at the latest messages and load history as you scroll. Streaming replies reuse completed paragraphs. When switching quickly, Vedex keeps at most one eligible idle subscription for up to four seconds while releasing the previous view.

## Origins

Vedex builds on [Verre v0.8.6](https://github.com/EveningStudy/verre/tree/v0.8.6) with Tauri, React, TypeScript and Rust. We integrate selected upstream changes. Thanks to EveningStudy and the Verre contributors. The Windows app uses a local embedded service and manual upgrades.

[MIT license](LICENSE) · [Third-party notices](apps/web/THIRD_PARTY_NOTICES.md)

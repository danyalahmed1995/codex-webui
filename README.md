# Codex Web UI

<p align="center">
  <img src="./logo/codex-color.svg" width="120" alt="Codex logo" />
</p>

A lightweight, local graphical interface for the [OpenAI Codex CLI](https://github.com/openai/codex). It brings Codex CLI conversations, session history, configuration, and file diffs into the browser while keeping Codex CLI as the underlying engine. Everything runs on `127.0.0.1` for a single local user.

This is an independent community project and is not affiliated with or endorsed by OpenAI. OpenAI and Codex names and marks belong to OpenAI.

[中文文档](./README.zh-CN.md) · [Development Guide](./DEVELOPMENT.md)

Original WebUI: [LuSeptem/codex-webui](https://github.com/LuSeptem/codex-webui) · Codex engine: [openai/codex](https://github.com/openai/codex)

Based on upstream **v0.1.1**.

---

## About this fork

A lightweight, Codex-inspired browser workspace built on the official Codex CLI. This fork focuses on a polished desktop-style interface, responsive rendering on older hardware, and efficient handling of large conversation histories without bundling Chromium or Electron.

The original agent, local authentication, and session storage remain unchanged. The browser is your choice: Firefox, Safari, or another compatible browser.

### Improvements over upstream

- Faster compressed session indexing using native Node.js Zstandard decompression when available, with a JavaScript fallback and early stream cleanup.
- Redesigned project sidebar, conversation view, and integrated prompt composer.
- Toggleable right-hand session inspector with live Git branch and uncommitted file count, recorded diffs, context usage, account limits, and session details.
- Persistent Codex and Claude Code-inspired palettes, each with light, dark, and system modes, plus independent blur, animation, and visual-effect controls.
- One-click performance mode for users who prefer a simpler rendering path.
- Preserved virtualized scrolling, local session replay, and localhost-only API protections.

Developed and tested in Firefox on an Intel MacBook Pro (2014) with legacy graphics. Performance varies by browser, hardware, and session size; this is not a claim of universal GPU compatibility.

## Preview

### Conversation workspace

![Redesigned Codex browser workspace](./docs/showcase.png)

### Session inspector

![Toggleable inspector with Git branch, changes and usage](./docs/showcase-inspector.png)

### Appearance and performance settings

![Appearance settings with independent effects and performance mode](./docs/showcase-appearance.png)

These screenshots are captured from `/showcase`, where the production `AppShell` and its real UI components run against an isolated synthetic data layer. The fixture includes three temporary projects and three non-project conversations; it does not read local sessions, invoke Codex CLI, access the real filesystem, or send requests to backend API routes.

## Why

The Codex CLI is powerful, but working entirely in a terminal is not always the most convenient way to follow long tasks or revisit earlier sessions. This project provides a lightweight browser-based GUI on top of Codex CLI so you can:

- Watch streaming conversations with rich rendering (Markdown, syntax-highlighted code, LaTeX, unified diffs)
- Browse and replay any past session — including 7-day-old `.jsonl.zst` archives
- Resume a finished session with a new prompt
- Tune model / reasoning effort / sandbox / approval policy visually, per session
- Navigate long sessions fast with virtualized scrolling and per-message navigation

It runs entirely locally. No server to deploy, no auth, no remote access — the dev and production servers bind to `127.0.0.1` only.

## Features

| Area | What it does |
|---|---|
| **Streaming conversation** | Connects to `codex app-server` over JSON-RPC and maps notifications to SSE in real time — agent messages, reasoning, command execution, file changes, MCP tool calls, web search, plan updates, and turn boundaries. The conversation view enters its running state immediately and inserts the submitted prompt locally before app-server starts, so a slow startup neither replaces it with the welcome screen nor hides the new message. |
| **Session replay** | Scans `~/.codex/sessions/` and `~/.codex/archived_sessions/` (including `.jsonl.zst` archives) and replays any past session through the same rendering pipeline as live streams. Unmatched historical turn-start records are finalized when replay ends, preventing stale running banners. |
| **Resume** | Pick a historical session, type a new prompt — earlier turns remain visible while the next app-server turn starts and appends to the same timeline. Selecting a project or history item also synchronizes the working directory to that project. New live sessions are made resumable after their thread starts. |
| **Isolated showcase** | Run the production interface at `/showcase` with fictional projects and conversations for safe screenshots, demos, visual QA, and onboarding. |
| **Diff viewer** | `file_change` items open a full-screen unified-diff dialog with add/remove/context line coloring, double line numbers, syntax highlighting, and one-click patch copy. |
| **Config panel** | Model, reasoning effort, collaboration mode (`Default` / `Plan`), sandbox, approval policy, and working directory — persisted per session in `localStorage`. |
| **Usage indicators** | Context usage remains specific to the selected conversation. Account rate limits in the session inspector are global, persist across session switches and page reloads, and are updated only by live execution rather than historical replay snapshots. If no browser cache exists, the app restores the most recently recorded account snapshot across sessions. |
| **Composer** | A rounded prompt surface groups the composer, working directory, model, reasoning effort, execution mode, permissions, and keyboard hints. |
| **Message bubbles** | User prompts use compact 8px vertical padding and a tight single-paragraph rhythm without changing multiline Markdown layout. |
| **Interactive questions** | Blocking `request_user_input` and newer asynchronous assistant questions render as option/text cards. On a CLI supporting async questions, an answer can also be typed into the composer when a single question is pending. Answers go to the existing turn, not a new execution. Submitted selections and custom replies remain visible in the live question cards. |
| **Desktop notifications** | Enable task completion notifications in Settings and allow browser permission. Successful live turns trigger one native desktop notification, even when the tab is in the background. Test the notification from Settings. |
| **Sidebar management** | Chat and project menus support deletion/removal into a recoverable, browser-local WebUI Trash. Restore items from the sidebar. No project files or original Codex history are deleted. |
| **User attachments** | Image inputs appear as compact thumbnails above the message bubble with full-screen preview. The preview supports continuous mouse-wheel zoom; panning activates only when the zoomed image exceeds the viewport and stops at the image edges within a 16px visual buffer, while fit and zoom controls remain available. Other files use a compact filename/path card. Codex-injected file and browser metadata is hidden from the visible message. |
| **Slash commands** | 15 codex CLI commands (`/approvals`, `/architect`, `/clear`, `/compact`, `/diff`, `/goal`, `/help`, `/init`, `/mode`, `/model`, `/plan`, `/review`, `/sandbox`, `/skills`, `/status`) with an autocomplete menu triggered by `/`. |
| **Skills `@` completion** | Scan `~/.codex/skills/` and enabled plugins, insert skill references via `@`. |
| **Conversation navigation** | A vertical dot rail on the left maps to each user message; hover for a preview tooltip, click to jump. The active dot auto-highlights as you scroll. |
| **Collapsible thinking process** | Continuous intermediate events (reasoning / command / file / search / mcp / plan) merge into a single collapsible block with a summary preview and action count. Collapsed summaries truncate within the gray header rather than overflowing it. |
| **Code highlighting** | Token colors match VSCode Dark+ / Light+ themes, verified for keywords, functions, strings, numbers, built-ins, and parameters. |
| **Response images** | Markdown images use bounded, theme-aware rendering. Local images under `~/.codex/visualizations/` are served through a guarded read-only endpoint; blocked or missing images show a compact fallback instead of a broken element. |
| **Virtual scrolling** | `@tanstack/react-virtual` with dynamic measurement keeps long sessions (hundreds of events) smooth. |
| **Abort** | Stop button (or closing the tab after confirming the browser warning) aborts the fetch, terminates the codex child process, and leaves the partial rollout on disk for resume. |
| **Appearance** | Persistent Codex/Claude Code-inspired style and independent light/dark/system mode, independently configurable blur, animations and decorative effects, plus one-click performance mode. |
| **Git inspector** | Toggleable panel reads the selected working directory's actual Git branch and counts staged, unstaged and untracked changes without modifying the repository. Refreshes while open and can display recorded session patches. |
| **Interface language** | Follows the system by default, with Simplified Chinese and English overrides. The compact language menu applies immediately, persists in `localStorage`, and updates the document language. |

## Prerequisites

- **Node.js 18.18+** (Next.js 15 requirement). Node.js 24 is recommended for native Zstandard decompression of archived sessions.
- **Codex CLI** installed and authenticated:

  ```bash
  npm install -g @openai/codex
  codex login          # ChatGPT sign-in (recommended)
  # — or —
  $env:CODEX_API_KEY = "sk-..."   # API key (exec-only)
  ```

  Verify: `codex --version` prints a version.

## Quick start

```bash
git clone https://github.com/danyalahmed1995/codex-webui.git
cd codex-webui
npm install
npm run dev
# open http://127.0.0.1:3000
```

Production:

```bash
npm run build
npm start              # serves on 127.0.0.1:3000
```

Both `dev` and `start` bind to `127.0.0.1` only — there is no remote access.

## Isolated showcase tool

`/showcase` is a standalone tool for presenting and testing the production interface without exposing your real projects or conversations. Start the app normally, then open [http://127.0.0.1:3000/showcase](http://127.0.0.1:3000/showcase).

It mounts the same production `AppShell` and UI components as the main application, backed by three fictional projects and three fictional non-project conversations. Use it for README screenshots, product demos, visual QA, and onboarding.

The showcase has its own cache and preferences, and every application API request is answered by in-memory fixtures. Unknown API routes and external requests are rejected. It does not read `CODEX_HOME`, local sessions, the real filesystem, or invoke Codex CLI; prompts entered in the composer receive synthetic responses only.

## Local API security

The application is intentionally local-only and has no user authentication. Every `/api/*` request passes through a local request boundary that requires a loopback URL and `Host`, rejects cross-origin and cross-site browser requests, and accepts write bodies only as `application/json`. These checks protect the local Codex execution bridge from cross-site request forgery while preserving normal browser and command-line access from the same machine.

Do not expose the server to a LAN or the public internet. The loopback and same-origin checks are defense in depth for the supported single-user local deployment, not a replacement for authentication in a remotely accessible service.

## How it works

```
Browser ──POST /api/exec──▶ Next.js Route Handler
                              │
                              ├─ spawn codex app-server (stdio JSON-RPC)
                              ├─ thread/start or thread/resume + turn/start
                              ├─ notifications ──▶ SSE ──▶ useReducer timeline
                              └─ requestUserInput ◀── POST /api/exec/respond

Browser ──GET /api/sessions/:id/events──▶ replay.ts
                                              │
                                              ├─ read rollout .jsonl[.zst]
                                              ├─ map items → item.completed events
                                              └─ SSE ──▶ same reducer as live
```

The backend never stores sessions itself — it reads codex's own rollout files directly, so there is exactly one source of truth. Live streams and replays feed the same reducer, so the rendering is identical.

### Binary resolution

The app resolves the codex binary in this order:

1. `CODEX_BIN` env var (absolute path to the executable)
2. `CODEX_JS` env var (absolute path to `@openai/codex/bin/codex.js`)
3. npm global `@openai/codex/bin/codex.js` launched via `node` (platform-independent, avoids Windows `.cmd` shim / `shell:true` injection risks)
4. `codex` resolved from `PATH` (fallback)

On Windows, discovery is shell-free: known npm global directories are checked without
launching `npm.cmd`, and the `PATH` fallback uses `where.exe` with `shell:false` and
accepts only directly executable paths. `.cmd`, `.bat`, and `.ps1` shims are not invoked.
This avoids creating an extra `cmd.exe` process when a message starts. Security software
may still prompt because the web server legitimately starts Codex; if that happens, use a
narrow trusted-app rule for this local app/Node/Codex installation instead of disabling
protection globally.

## Configuration

### Environment variables (`.env.local`)

| Variable | Default | Purpose |
|---|---|---|
| `CODEX_BIN` | — | Absolute path to the codex executable. On Windows, prefer the real binary (not the `.cmd` shim). |
| `CODEX_JS` | — | Absolute path to `@openai/codex/bin/codex.js` (the Node launcher). Useful when native binary resolution fails. |
| `CODEX_HOME` | `~/.codex` | Override the codex home directory (where `sessions/`, `archived_sessions/`, `auth.json`, and `skills/` live). |

### In-app preferences

Model, reasoning effort, collaboration mode, sandbox, approval policy, and the working directory are saved per session to `localStorage` under `codex-webui-prefs-v3` and shared across all UI panels via SWR. The interface language is stored independently under `codex-webui-language` as `system`, `zh-CN`, or `en`.

## Plugins and skills

Open **Plugins & Skills** in the sidebar to inspect installed plugins, enabled or disabled skills, and MCP tool catalogs. Discovery uses the installed CLI's native `plugin/list`, `skills/list` and `mcpServerStatus/list` requests, scoped to the selected working directory. It runs only on demand, caches successful discovery briefly, and supports manual refresh. The composer skill picker also uses native discovery when typing `@`, with a filesystem fallback for older CLIs. The picker inserts the existing text reference syntax; this is not a native structured skill attachment.

Computer Use is shown as a plugin and MCP capability, not as a fabricated skill. A discovered tool catalog or enabled plugin is not proof that desktop permissions or a live tool session work. Standalone inventory does not inspect the active turn's runtime connection. The catalog is read-only; it does not install, enable, authenticate, or execute plugins and does not expose credentials or tool schemas. The public showcase uses synthetic inventory.

## Composer and conversation

The docked composer shares the selected workspace palette, keeps attachments and execution actions distinct from the configuration controls, and expands multiline drafts up to a bounded height. Configuration controls wrap in narrower chat columns; dropdowns stay within the visible conversation area when the inspector is open. The dock uses a small decorative fade instead of a continuously blurred conversation surface. Shadows, animation and the fade respect the existing performance options.

## Files and clipboard images

- Click the **+** in the composer, drop files onto the composer, or paste an image from the clipboard (Cmd+V / Ctrl+V). Preview and remove attachments before sending; ordinary text paste still works.
- Attach up to 8 files, 20 MiB per file and 50 MiB in total. PNG, JPEG, WebP and GIF are sent as native Codex image input. Other files are supplied as readable local paths; Codex may need a suitable tool to interpret formats such as PDFs or spreadsheets.
- Attachments work for new messages, resumed conversations and follow-ups to the active turn. Structured question answers are text-only.
- Files are copied to `$CODEX_HOME/webui-attachments` (default `~/.codex/webui-attachments`), using private directories and unique identifiers, not into the project. Files are only uploaded when sending; failed uploads retain the unsent draft. Filenames are sanitized for local storage. Sent attachments are retained for replay and resumption; WebUI Trash does not delete those copies. Unsaved attachments are not persisted across reloads.
- The local API serves only stored attachment IDs, not arbitrary paths. Browser uploads remain same-origin, and non-image downloads are served as attachments. Public showcase mode does not upload files.

## Live follow-ups and response speed

- While a turn is running, type a follow-up in the composer and send it with Enter or the arrow button. It uses Codex's `turn/steer` request and targets the exact active turn rather than launching a new task. The separate Stop button is still available.
- During initialization, draft a follow-up and send once the turn is ready. If Codex is waiting for structured input, answer through the card (or the composer for a single non-secret async question). A failed follow-up keeps its draft for manual retry.
- Choose **Standard** or **Fast** in the composer for models whose installed Codex catalog advertises the priority service tier. Fast is opt-in and may increase usage; it is separate from reasoning effort and applies when starting the next turn. The inspector identifies the confirmed tier for live execution.
- Follow-ups are handed to the CLI for processing at its supported interruption points; they do not instantly terminate a currently running command. Background execution remains outside the scope of this client.

## Reliability and performance

- Live assistant text is delivered in adaptive paint-aligned batches, with a deadline for background tabs. Only the active response subscribes to streaming text, avoiding whole-workspace renders. Only the changing Markdown tail is reparsed during long responses; syntax highlighting is deferred until the message completes. The complete message is rendered by the standard Markdown renderer when the item finishes.
- The active text caret sits beside the last rendered content, rather than in a separate bottom row. New text uses a small opacity-only reveal. The existing animation setting and reduced-motion preference disable these effects.
- The virtualized conversation follows the live edge while you remain at the bottom, without pulling you away from older messages when you scroll up.


- Active executions are protected by a confirmation before conversation navigation, and the browser warns before reloading or closing the tab. This does not make jobs independent of the browser.
- The composer retains unsent drafts when switching conversations within the same page; drafts are not persisted across browser reloads.
- History replay must finish before sending a new prompt. The session index caches unchanged rollout metadata, tolerates damaged/duplicate files, and offers incremental loading in the sidebar.
- Live assistant text is coalesced for rendering, and command starts are reconciled with their completed items. Interrupted or disconnected executions are not reported as successful.
- Account usage comes from supported live notifications; old reset timestamps are explicitly labeled as historical snapshots.

## Known limitations

- **Local Trash, not filesystem deletion.** Removed chats and projects are hidden only in this browser profile. Removing a project hides its conversations until the project is restored. Clearing site storage resets the Trash. The original Codex client and its session files are unaffected.
- **Notification permission.** Desktop notifications require a supported browser, site permission and OS notification permission. Keep the WebUI tab open; this is not a background-job or push-notification service.
- **Answer receipts.** Confirmed replies remain visible throughout the current live conversation, including virtual-row remounts. Historical replay does not reconstruct interactive answer cards from original rollout records. Secret answers are not retained in display receipts.

- **Interactive questions depend on CLI capabilities.** Blocking questions use the server-request response mechanism; newer asynchronous questions use turn steering. A closed or interrupted turn cannot receive answers, and ordinary follow-ups are supported while the active turn accepts steering. Blocking questions must be answered through their card. Permission approvals remain separate and are routed to Codex's automatic reviewer.
- **Windows `.cmd` shim.** If codex is installed via npm on Windows, the app prefers launching `codex.js` through `node` to avoid `.cmd` shim / `shell:true` security issues. If that fails, set `CODEX_BIN` to the real executable.
- **Single user.** No authentication, no multi-tenant isolation. Bind is `127.0.0.1` only.
- **Single active stream per page.** Switching conversations during a live execution requires confirmation and stops the task. Background jobs and simultaneous execution across conversations are not implemented.
- **Rollout read-only.** The UI never writes to `~/.codex/sessions/`; codex is the sole writer. Archived `.jsonl.zst` files are decompressed on the fly using native Node.js Zstandard when available, otherwise `fzstd`.
- **Inspector metadata.** Historical session diffs and sources depend on available structured events. Subagent completion counts are not inferred when completion events are missing. Live Git counts are working-tree changes, not a count of files changed by Codex alone.

## Troubleshooting

**`codex executable not found`** — Set `CODEX_BIN` to the absolute path of the codex binary, or ensure `codex` is on `PATH` and `codex --version` works in the same shell you use to start the dev server.

**`Model metadata for 'gpt-5-codex' not found`** — This is a codex CLI warning (shown as an error card in the timeline), not a Web UI issue. Run `codex` in a terminal directly to confirm; switch models in the config panel if needed.

**Hydration warnings in console** — `data-trae-ref` attributes injected by browser automation tooling can cause SSR/client attribute mismatch warnings. These are dev-only artifacts and do not affect production.

**Port 3000 in use** — Another process (often a stale dev server) holds the port. Kill it or run on a different port: `npx next dev -H 127.0.0.1 -p 3001`.

## Tech stack

Next.js 15 (App Router) · React 19 · TypeScript · Tailwind CSS · SWR · @tanstack/react-virtual · react-markdown · rehype-highlight · KaTeX · fzstd · lucide-react · next-themes

## Development

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the project architecture, directory layout, conventions, and guides for extending the app (adding event types, slash commands, etc.).

## License

Released under the [MIT License](./LICENSE). See [Third-Party Notices](./THIRD_PARTY_NOTICES.md) for bundled third-party material. OpenAI and Codex names and marks are not licensed under the project license.

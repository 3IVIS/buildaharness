# @buildaharness/desktop

Tauri v2 shell around `@buildaharness/chat-ui`. This package has no frontend
of its own — `src-tauri/tauri.conf.json` points `devUrl` at chat-ui's Vite
dev server (`http://localhost:3010`) and `frontendDist` at its built
`../../chat-ui/dist`, and runs chat-ui's own `dev`/`build` scripts as
`beforeDevCommand`/`beforeBuildCommand` (with `cwd` set to the repo root, since
npm workspace commands need to run from there).

The window holds Aielia Chat, Aielia Write (alpha) and, in development, Email, Plan and Routines: the drop-down after "Aielia" in
the title switches between them in place (`appSwitchHandler` in chat-ui's `src/app-switch.ts`; disabled while a turn
or a Write command is running). See the [chat-ui README](../chat-ui/README.md) for each screen.

Storage is filesystem-backed, not Dexie/IndexedDB: `packages/chat-ui/src/App.tsx`
detects `isTauri()` and, if true, builds `FileSystemAdapter`/`FileSystemExperienceStore`
(from `@buildaharness/runtime`) over a `@tauri-apps/plugin-fs`-backed `FsBackend`
(`packages/chat-ui/src/tauri-fs-backend.ts`), rooted at `appLocalDataDir()` — on
macOS that's `~/Library/Application Support/com.buildaharness.assistant/`. The
`fs` plugin is registered in `src-tauri/src/lib.rs` and scoped in
`src-tauri/capabilities/default.json` via the `fs:allow-applocaldata-*-recursive`
permission sets. See Phase 3 of the internal plan.
**Naming:** the app, installers and binary are all `Aielia` / `aielia-desktop`. The bundle identifier
(`com.buildaharness.assistant`), the keychain service name and the Windows key folder
(`%LOCALAPPDATA%\buildaharness-assistant`) keep the old name on purpose — they are storage locations,
and renaming them would orphan users' saved chats and API keys without a migration.
The window (1100x760, minimum 520x420) saves and restores its position via
`tauri-plugin-window-state`.

## Commands

```bash
npm run dev --workspace=packages/desktop     # opens the native window against chat-ui's dev server
npm run build --workspace=packages/desktop   # release binary + installers under src-tauri/target/release
```

Requires a Rust toolchain (`rustup`) — Tauri 2.11's dependencies need
`rustc >= 1.88`.

## Settings and the workspace picker

chat-ui's gear-icon Settings screen (see `packages/chat-ui/README.md`) is
identical here, plus a desktop-only Workspace section: "Choose…" opens a
native folder-picker dialog (`choose_workspace_directory`), and the pick takes
effect when the settings are saved. The Rust side holds the workspace folder
(`src-tauri/src/host_settings.rs`): it is stored in `settings.json` in a folder
named `com.buildaharness.assistant.host`, next to the app's local data folder
and outside the page's filesystem scope. No command takes a workspace folder
from the page. A folder saved by an earlier version is carried over after one
system confirmation. Until a folder is chosen, a released app uses a folder of its
own, `com.buildaharness.assistant.workspace`, next to its local data folder; a
development build uses the monorepo it was built from.

File access inside the workspace goes through the `workspace_*` commands
(`tauri-workspace-fs-backend.ts`), which reject `..`, paths resolving outside
the workspace, and the settings folder. Write's repository and source folders
use `pick_workspace_directory` and the read-only `picked_folder_*` commands:
only folders picked since the app started, and the workspace is not changed.

## Files, printing and routines

Exports are saved through the system save dialog, which gives the app leave to write that one file; PDF goes through the
system print dialog (the `print_window` command). While a routine is on, closing the window keeps the app running behind a
tray (menu bar) icon, and Quit in its menu stops it; "start at login" is off unless ticked on the Routines screen (see
chat-ui's README, "Aielia Routines").

## LLM backend

The desktop Settings screen offers the `llmBackend` values below. `claude-cli` (shells out to
the local `claude` CLI) is deliberately not a pickable option in the desktop UI; it is selected only by
setting `ASSISTANT_LLM_BACKEND=claude-cli` in the environment the app is launched from (read via the
`get_env_llm_backend` command, same values and fallback as the aielia CLI), and Settings then shows it read-only. `App.tsx`'s
`createLlmClient()` is shared between the plain-browser and desktop build
paths, and picks the `ILLMClient` from `config.llmBackend` the same way on
both, so they behave identically to the browser build:

- `local` — your own OpenAI-compatible server (Ollama, LM Studio) at the "Server address"; no key.
- `proxy` — `LLMClient`, talks to a self-hosted `@buildaharness/proxy`
  deployment, same as chat-ui's plain-browser build.
- `anthropic`/`openai`/`openrouter`/`deepseek` — `AnthropicLLMClient`/
  `OpenAICompatibleLLMClient` (`@buildaharness/runtime`), calling the
  provider directly with a user-supplied API key. The `proxy` and these
  direct backends make their HTTP calls through the Rust command `http_request`
  (`tauri-http.ts`, which `App.tsx` passes to the clients as `fetchImpl`): the
  webview's CSP (`connect-src 'self' ipc:`) blocks its own `fetch` to any remote
  host, and the page has no HTTP permission. Set the key and pick a backend from
  the Provider section in Settings (see `packages/chat-ui/README.md`). Saved keys
  (API key, proxy token, search key, Write's GitHub token) are in the OS keychain
  (macOS `security`, Linux `secret-tool` from libsecret, Windows a DPAPI-encrypted
  file under `%LOCALAPPDATA%`) and stay in Rust: the page stores or deletes them and
  learns only whether one exists, and `http_request` adds each to requests for its
  own destination. A key written in the settings file by an earlier version is moved
  on first load. If the keychain can't be read the app continues without the key
  rather than failing.

## Webview security

`tauri.conf.json` sets a restrictive `security.csp` (`default-src 'self'`,
`script-src 'self'`, `connect-src 'self' ipc: http://ipc.localhost`,
`frame-ancestors 'none'`, no objects or forms) so injected markup cannot load
remote resources; `devCsp` is looser, for Vite HMR. The capabilities grant the page
no HTTP permission: all requests go through `src-tauri/src/http_bridge.rs`, which
refuses cloud metadata addresses always, and addresses on this computer or the local
network unless it is a model call to an endpoint you confirmed in a system dialog
(a local model server or self-hosted proxy asks once). The check is applied to the
addresses the connection is opened to. `fetch_url`'s SSRF guard needs DNS, which a
webview doesn't have, so it also resolves hostnames through the `dns_lookup` Tauri
command (`tauri-dns-resolver.ts`).

## Shell

Turning "Shell" on in Settings (`config.enableShell`) asks for a system
confirmation, after which the Rust side records it. It then does two things on
the desktop build: `run_claude_prompt_with_file_tools` sets
`ENABLE_SHELL_TOOLS=1` on the file-tools MCP server's env so it registers `run_shell_command` (`file-tools-mcp-server.mjs`) alongside
read/list/write. A proposed write, command or undo is always staged first
through the same pending-action flow the CLI uses; on the desktop the Rust side
keeps the staged action (`stage_action`, `src-tauri/src/actions.rs`) and carries
it out by id (`execute_action`), since the webview can't spawn processes or write
workspace files itself. Nothing happens until the user approves in the UI and
then accepts a system dialog showing the command, or the file and the start of
its new content. The command dialog stays when "skip permissions" is on; writes
and undos then run without one, after a single confirmation of that choice.
A command too long to show in full (over 4 000 characters or 40 lines) is not
run. The timeout is capped at 10 minutes. The Rust executor caps output at 20 000 bytes, reduces the child's env to
`PATH`/`HOME`/`USERPROFILE`/`LANG` (on Windows also `SystemRoot`, `SystemDrive`,
`TEMP`, `TMP`), points `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`
(and lowercase variants) at a closed loopback port so proxy-aware clients
(curl, wget, pip, npm, git) fail closed like the CLI's deny-all default (not a
sandbox: a client that ignores proxy variables is unaffected), and on timeout (`config.shellTimeoutMs`,
default 30 s) kills the whole process group, not just the top-level shell (a process
left running in the background keeps the command open, so it is held to the same
timeout) —
parity with `shell-executor.ts`'s Node implementation (`detached` + a
negative-pid signal). On Unix, the child is spawned via `process_group(0)`
(making it the leader of its own new process group) and killed via
`kill -KILL -<pgid>`, reaching a backgrounded/unwaited grandchild the same
way the CLI's negative-pid kill does. On Windows, which has no
process-group-signal equivalent, `taskkill /F /T /PID <pid>` walks and
force-kills the whole descendant tree instead — the closest available
guarantee.

## Diagnostics health check

Settings' Diagnostics > Health section (see `packages/chat-ui/README.md`)
checks the `claude` binary here via a new `check_claude_available` Tauri
command (`src-tauri/src/lib.rs`) — the desktop equivalent of the CLI's
`/doctor` running `claude --version`. Returns `Ok(false)` rather than an
error for "not found"/non-zero exit, since that's an expected health-check
outcome, not an internal failure; no hard timeout on a hung binary (accepted
simplification vs. the CLI's 3s-timeout version — see that command's doc
comment).

## Distribution

Tagged releases (`git tag desktop-v0.1.0 && git push origin desktop-v0.1.0`)
build installers for macOS (universal), Linux (`.deb`/`.rpm`/`.AppImage`), and
Windows (`.msi`/`.exe`) via `.github/workflows/build-desktop.yml`, attached as
a draft GitHub Release.

**These builds are unsigned.** No Apple notarization, no Windows code-signing
cert — that's a distribution/cost decision deferred past getting a working
build into contributors' hands (see Phase 4 of the internal plan).
In practice:

- **macOS**: Gatekeeper blocks the app as "damaged" or "from an unidentified
  developer." Right-click → Open, or `xattr -d com.apple.quarantine
  /Applications/Aielia.app` once downloaded.
- **Windows**: SmartScreen warns on first run. "More info" → "Run anyway."
- **Linux**: no warning — nothing to bypass.

## This is one of three front ends

The browser build (`@buildaharness/chat-ui` on its own, Dexie/IndexedDB
storage), this desktop app (same chat-ui, filesystem storage), and the CLI
(`@buildaharness/aielia`'s `cli.ts`, also filesystem storage) all
run the identical `PersonalAssistant`/harness underneath — see that package's
README for the full comparison table.

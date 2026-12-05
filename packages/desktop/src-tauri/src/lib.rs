use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::SystemTime;
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

mod host_settings;
use host_settings::{HostState, WorkspaceInfo};

mod mail_cache;
mod mail_imap;
mod mail_keychain;
mod mail_local_apple;
mod mail_local_script;
mod mail_monitor;
mod mail_sso;
mod mail_net;

/// The monorepo root, computed from this crate's compile-time location
/// (`packages/desktop/src-tauri`) rather than the process's runtime cwd — dev-mode-only
/// wiring so "what is this repo about"-style questions have something real to read via
/// read_file/list_directory (see run_claude_prompt_with_file_tools below). A production
/// desktop build would need this bundled as a proper Tauri resource instead of reaching
/// into the monorepo by relative path.
fn dev_workspace_root() -> Result<PathBuf, String> {
  Path::new(env!("CARGO_MANIFEST_DIR"))
    .join("../../..")
    .canonicalize()
    .map_err(|e| format!("Couldn't resolve the dev workspace root: {e}"))
}

/// Path to aielia's plain-Node-ESM MCP server script — see that file's own doc
/// comment for why it's plain .mjs rather than compiled TS. Read directly from `src/`
/// (identical to what the package's build script copies verbatim into `dist/`) so editing
/// the MCP server doesn't require an aielia rebuild to take effect here.
fn dev_file_tools_mcp_server_path() -> Result<PathBuf, String> {
  let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../aielia/src/file-tools-mcp-server.mjs");
  path
    .canonicalize()
    .map_err(|e| format!("Couldn't resolve the file-tools MCP server path: {e}"))
}

/// Desktop equivalent of aielia's doctor-checks.ts checkClaudeCli — backs the
/// Settings screen's Diagnostics > Health section (see chat-ui's gui-doctor-checks.ts). Same
/// `claude --version` probe and CLAUDE_PATH resolution as run_claude_prompt/
/// run_claude_prompt_with_file_tools, just checking exit status rather than running a real
/// turn. Returns `Ok(false)` (not an `Err`) for "the binary isn't there or didn't exit 0" —
/// that's an expected, common outcome for a health check, not an internal failure; only a
/// genuine inability to spawn a process at all is treated as an error here.
///
/// Known simplification vs. the CLI's checkClaudeCli: no hard timeout on a hung binary — `Command::status()`
/// blocks synchronously with no easy cancellation short of a polling wait_timeout loop, and `claude --version`
/// returning near-instantly is the overwhelmingly common case. Accepted tradeoff for a Settings-screen
/// diagnostic check, not treated as equivalent to the CLI's 3s-timeout guarantee.
#[tauri::command]
async fn check_claude_available() -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(|| {
    let claude_path = std::env::var("CLAUDE_PATH").unwrap_or_else(|_| "claude".to_string());
    match Command::new(&claude_path).arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status() {
      Ok(status) => Ok(status.success()),
      Err(_) => Ok(false),
    }
  })
  .await
  .map_err(|e| format!("Internal error checking claude availability: {e}"))?
}

/// The raw `ASSISTANT_LLM_BACKEND` value, if set — the desktop counterpart of the aielia CLI's env
/// var of the same name (cli-config.ts's envOverridesFromProcessEnv). Parsing/validation stays in
/// the frontend (browser-config.ts's llmBackendFromEnvValue) so both surfaces share one rule.
#[tauri::command]
fn get_env_llm_backend() -> Option<String> {
  std::env::var("ASSISTANT_LLM_BACKEND").ok()
}

/// A native folder picker; `None` if the user cancelled. The dialog plugin's callback fires on its own thread, so a
/// channel brings the answer back.
async fn pick_folder(app_handle: &tauri::AppHandle) -> Result<Option<String>, String> {
  let (tx, rx) = mpsc::channel();
  app_handle.dialog().file().pick_folder(move |folder| {
    let _ = tx.send(folder);
  });
  let folder = tauri::async_runtime::spawn_blocking(move || rx.recv())
    .await
    .map_err(|e| format!("Internal error waiting on folder picker: {e}"))?
    .map_err(|e| format!("Folder picker channel closed unexpectedly: {e}"))?;
  Ok(folder.map(|p| p.to_string()))
}

/// Picks a folder to read from (Write's repository and source folders). It can be read through the `picked_folder_*`
/// commands until the app closes, and does not change the workspace.
#[tauri::command]
async fn pick_workspace_directory(app_handle: tauri::AppHandle) -> Result<Option<String>, String> {
  let picked = pick_folder(&app_handle).await?;
  if let Some(folder) = &picked {
    app_handle.state::<HostState>().grant_read_folder(folder);
  }
  Ok(picked)
}

/// Picks the workspace folder (Settings). It takes effect when the settings are saved: see `resolve_workspace_root`.
#[tauri::command]
async fn choose_workspace_directory(app_handle: tauri::AppHandle) -> Result<Option<String>, String> {
  let picked = pick_folder(&app_handle).await?;
  if let Some(folder) = &picked {
    app_handle.state::<HostState>().set_pending_pick(folder.clone());
  }
  Ok(picked)
}

/// A system confirmation over the main window. Closing it counts as "no". Must not be called on the main thread.
fn confirm_with_user(app_handle: &tauri::AppHandle, title: &str, message: String, accept: &str) -> bool {
  let mut dialog = app_handle
    .dialog()
    .message(message)
    .title(title)
    .kind(MessageDialogKind::Warning)
    .buttons(MessageDialogButtons::OkCancelCustom(accept.to_string(), "Cancel".to_string()));
  if let Some(window) = app_handle.get_webview_window("main") {
    dialog = dialog.parent(&window);
  }
  dialog.blocking_show()
}

fn dev_workspace_root_string() -> Result<String, String> {
  Ok(dev_workspace_root()?.to_string_lossy().to_string())
}

fn current_workspace_root(app_handle: &tauri::AppHandle) -> Result<String, String> {
  app_handle.state::<HostState>().workspace_root(dev_workspace_root_string)
}

/// The workspace folder in force. `requested` is the one in the page's settings: it applies if it was just picked in
/// Settings, or, for settings saved by an earlier version, after one confirmation. See HostState::resolve_workspace.
#[tauri::command]
async fn resolve_workspace_root(app_handle: tauri::AppHandle, requested: Option<String>) -> Result<WorkspaceInfo, String> {
  tauri::async_runtime::spawn_blocking(move || {
    app_handle.state::<HostState>().resolve_workspace(requested.as_deref(), dev_workspace_root_string, |folder| {
      confirm_with_user(
        &app_handle,
        "Confirm workspace folder",
        format!("Keep using this folder as Aielia's workspace? Aielia can read and write files in it.\n\n{folder}"),
        "Use folder",
      )
    })
  })
  .await
  .map_err(|e| format!("Internal error resolving the workspace folder: {e}"))?
}

/// Records whether shell commands are allowed, asking before turning them on. Returns the setting now in force.
#[tauri::command]
async fn set_shell_enabled(app_handle: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || {
    app_handle.state::<HostState>().set_shell_enabled(enabled, || {
      confirm_with_user(
        &app_handle,
        "Allow shell commands",
        "Allow Aielia to run shell commands on this computer? Each command is still shown for confirmation before it runs.".to_string(),
        "Allow",
      )
    })
  })
  .await
  .map_err(|e| format!("Internal error changing the shell setting: {e}"))?
}

#[derive(serde::Serialize)]
struct ToolCallOutcome {
  stdout: String,
  /// Raw JSON text of a `.pending-actions/<id>.json` record staged mid-call, if any — the
  /// frontend parses and reduces it via aielia's shared `stagedActionInput`
  /// (see claude-cli-prompt.ts), the same way claude-cli-llm-client.ts's
  /// findPendingActionStagedSince result feeds into it for the CLI front end.
  staged_action: Option<String>,
}

/// Scans `<workspace_root>/.pending-actions/` for the record staged during this call — mirrors
/// claude-cli-llm-client.ts's findPendingActionStagedSince, done here in Rust instead of a
/// second Tauri fs-plugin round-trip since this directory has nothing to do with the
/// webview's own fs permissions (it's read by this Rust process directly, off the main
/// thread, the same way the `claude`/MCP-server subprocess tree wrote it).
///
/// When the MCP server staged more than one action this call ("run X AND write Y"), every
/// record lands here in `read_dir`-arbitrary order. Returns the chain head — the record with the
/// earliest `stagedAt` — because the resolver walks `nextPendingActionId` forward from whichever
/// record it is handed; returning a later link would orphan the earlier, still-unresolved action.
/// An entry that cannot be read or parsed (deleted or half-written mid-scan) is skipped, never
/// ending the scan and losing its siblings.
fn find_staged_action(workspace_root: &Path, since: SystemTime) -> Option<String> {
  let dir = workspace_root.join(".pending-actions");
  let entries = std::fs::read_dir(dir).ok()?;
  let mut earliest: Option<(serde_json::Value, String)> = None;
  for entry in entries.flatten() {
    let path = entry.path();
    if path.extension().and_then(|e| e.to_str()) != Some("json") {
      continue;
    }
    let Some(modified) = entry.metadata().ok().and_then(|m| m.modified().ok()) else { continue };
    // Small buffer against filesystem mtime rounding being coarser than SystemTime's
    // precision — mirrors claude-cli-llm-client.ts's 1s buffer for the same reason.
    if modified + std::time::Duration::from_secs(1) < since {
      continue;
    }
    let Ok(contents) = std::fs::read_to_string(&path) else { continue };
    let Ok(record) = serde_json::from_str::<serde_json::Value>(&contents) else { continue };
    let staged_at = record.get("stagedAt").cloned().unwrap_or(serde_json::Value::Null);
    let is_earlier = match &earliest {
      None => true,
      Some((best, _)) => staged_before(&staged_at, best.get("stagedAt").unwrap_or(&serde_json::Value::Null)),
    };
    if is_earlier {
      earliest = Some((record, contents));
    }
  }
  earliest.map(|(_, contents)| contents)
}

/// `a < b` for a record's `stagedAt` (an ISO-8601 string, or a number): the same ordering the TypeScript `<` gives.
fn staged_before(a: &serde_json::Value, b: &serde_json::Value) -> bool {
  match (a, b) {
    (serde_json::Value::String(x), serde_json::Value::String(y)) => x < y,
    (serde_json::Value::Number(x), serde_json::Value::Number(y)) => x.as_f64().unwrap_or(f64::MAX) < y.as_f64().unwrap_or(f64::MAX),
    _ => false,
  }
}

/// Strips an MCP-qualified tool name (`mcp__<server>__<tool>`, how Claude Code CLI surfaces
/// a tool registered via --mcp-config) down to the bare name — mirrors aielia's
/// stripMcpToolPrefix (tool-step.ts) exactly; kept in sync by hand since Rust can't import
/// that TS module, the same tradeoff already accepted for file-tools-mcp-server.mjs
/// duplicating file-tools.ts's sandboxing logic.
fn strip_mcp_prefix(name: &str) -> String {
  if let Some(rest) = name.strip_prefix("mcp__") {
    if let Some(idx) = rest.find("__") {
      return rest[idx + 2..].to_string();
    }
  }
  name.to_string()
}

#[derive(serde::Serialize, Clone)]
struct ToolStepPayload {
  tool: String,
  input: serde_json::Value,
}

/// Event name the frontend listens for (see chat-ui's TauriClaudeCliLLMClient) — one per
/// tool_use block, emitted as the stream is parsed, live.
const TOOL_STEP_EVENT: &str = "claude-tool-step";

/// The desktop-app equivalent of ClaudeCliLLMClient.callChatStructured's MCP-wiring branch:
/// wires aielia's file-tools MCP server into a single `claude -p` call and lets
/// Claude Code's own agentic loop call read_file/list_directory/write_file autonomously —
/// scoped to the workspace folder this process holds (HostState), the same one the workspace_*
/// commands use. write_file/run_shell_command only ever stage (never execute inline),
/// exactly like the CLI backend; a staged action is detected via find_staged_action and surfaced
/// to the frontend as raw JSON instead of applied here — actually running an approved shell
/// command happens later, via run_shell_command below, once the user approves. Uses
/// --output-format stream-json (not the single-object 'json') and reads stdout line-by-line
/// as the process runs, emitting a TOOL_STEP_EVENT for every tool_use block as soon as it
/// appears — otherwise these calls are invisible until the whole subprocess call finishes,
/// since Claude Code's own agentic loop resolves them internally. Mirrors
/// claude-cli-llm-client.ts's invokeClaudeStreaming. run_shell_command is only registered on the
/// MCP server when shell commands are allowed (HostState), mirroring the CLI's `config.enableShell` gate.
#[tauri::command]
async fn run_claude_prompt_with_file_tools(
  app_handle: tauri::AppHandle,
  system_prompt: String,
  prompt: String,
  model: Option<String>,
) -> Result<ToolCallOutcome, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let enable_shell_tools = app_handle.state::<HostState>().shell_enabled();
    let claude_path = std::env::var("CLAUDE_PATH").unwrap_or_else(|_| "claude".to_string());
    let workspace_root = PathBuf::from(current_workspace_root(&app_handle)?);
    let mcp_server_path = dev_file_tools_mcp_server_path()?;

    let mut mcp_env = serde_json::json!({ "WORKSPACE_ROOT": workspace_root.to_string_lossy() });
    if enable_shell_tools {
      mcp_env["ENABLE_SHELL_TOOLS"] = serde_json::Value::String("1".to_string());
    }

    let mcp_config = serde_json::json!({
      "mcpServers": {
        "file-tools": {
          "command": "node",
          "args": [mcp_server_path.to_string_lossy()],
          "env": mcp_env
        }
      }
    })
    .to_string();

    let mut args: Vec<String> = vec![
      "--print".into(),
      "--output-format".into(),
      "stream-json".into(), // streamed so tool_use events can be reported live, not just the final answer
      "--verbose".into(),   // required by --print whenever --output-format is stream-json
      "--tools".into(),
      "".into(),
      "--no-session-persistence".into(),
      "--system-prompt".into(),
      system_prompt,
      "--mcp-config".into(),
      mcp_config,
      "--strict-mcp-config".into(),
      "--dangerously-skip-permissions".into(), // headless -p mode has no way to answer an interactive tool-permission prompt
    ];
    if let Some(m) = model {
      args.push("--model".into());
      args.push(m);
    }
    // "--" ends option parsing: a prompt that begins with "-" (or spells out "--mcp-config ...") must
    // be taken as the prompt, never as a claude option.
    args.push("--".into());
    args.push(prompt);

    let call_started_at = SystemTime::now();

    // cwd still pinned to the OS temp dir, same as the tool-free path — read_file/
    // list_directory/write_file are scoped to workspace_root via WORKSPACE_ROOT above,
    // which is independent of claude's own cwd (only used for its own project instructions/.mcp.json
    // auto-loading, which this deliberately avoids — see run_claude_prompt's doc comment).
    let mut child = Command::new(&claude_path)
      .args(&args)
      .current_dir(std::env::temp_dir())
      .stdout(Stdio::piped())
      .stderr(Stdio::piped())
      .spawn()
      .map_err(|e| format!("Couldn't run \"{claude_path}\": {e}"))?;

    let stdout = child.stdout.take().expect("piped stdout");
    // Drain stderr concurrently: it was only read after stdout hit EOF, so a child that writes more
    // than a pipe buffer (~64KB) to stderr while still producing stdout would block on stderr and
    // never close stdout, deadlocking this call. Capped so a flood cannot exhaust memory.
    let stderr_handle = child.stderr.take().map(|r| {
      std::thread::spawn(move || {
        use std::io::Read;
        let mut r = r;
        let mut buf: Vec<u8> = Vec::new();
        let _ = (&mut r).take(1_000_000).read_to_end(&mut buf);
        let _ = std::io::copy(&mut r, &mut std::io::sink());
        String::from_utf8_lossy(&buf).into_owned()
      })
    });
    let mut final_result_line: Option<String> = None;

    for line in BufReader::new(stdout).lines() {
      let Ok(line) = line else { break };
      if line.trim().is_empty() {
        continue;
      }
      let Ok(event) = serde_json::from_str::<serde_json::Value>(&line) else {
        continue; // stream-json is one complete JSON object per line — an unparseable line is never expected, but must never crash the stream
      };

      match event.get("type").and_then(|v| v.as_str()) {
        Some("assistant") => {
          let blocks = event
            .get("message")
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_array())
            .cloned()
            .unwrap_or_default();
          for block in blocks {
            if block.get("type").and_then(|v| v.as_str()) != Some("tool_use") {
              continue;
            }
            let name = block.get("name").and_then(|v| v.as_str()).unwrap_or_default();
            let input = block.get("input").cloned().unwrap_or_else(|| serde_json::json!({}));
            let _ = app_handle.emit(TOOL_STEP_EVENT, ToolStepPayload { tool: strip_mcp_prefix(name), input });
          }
        }
        Some("result") => final_result_line = Some(line),
        _ => {}
      }
    }

    let stderr_text = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    let status = child.wait().map_err(|e| format!("Couldn't wait on \"{claude_path}\": {e}"))?;

    if !status.success() {
      let err = claude_failure_message(final_result_line.as_deref().unwrap_or(""), &stderr_text, &status.to_string());
      // invoke() rejections reach the frontend as a bare string with no code/name, and the
      // catch site only shows classifyError's generic fallback copy — this is the only place
      // the real cause is visible. Goes to this process's stderr, i.e. the `tauri dev` terminal.
      eprintln!("[run_claude_prompt_with_file_tools] {err}");
      return Err(err);
    }

    if final_result_line.is_none() {
      eprintln!("[run_claude_prompt_with_file_tools] stream ended with no `result` event (stderr: {stderr_text:?})");
    }

    let staged_action = find_staged_action(&workspace_root, call_started_at);
    Ok(ToolCallOutcome { stdout: final_result_line.unwrap_or_default(), staged_action })
  })
  .await
  .map_err(|e| format!("Internal error running claude: {e}"))?
}

/// What to report when `claude` exits with a failure. With `--output-format json` the CLI reports some failures (a logged-out session:
/// "Not logged in · Please run /login") as `{"is_error":true,"result":"..."}` on stdout and leaves stderr empty, so reading stderr alone lost the
/// reason. Order: stderr, then the `result` in the JSON on stdout, then the exit status. Mirrors `claudeFailureMessage` in aielia's claude-cli-prompt.ts.
fn claude_failure_message(stdout: &str, stderr: &str, status: &str) -> String {
  let err = stderr.trim();
  if !err.is_empty() {
    return err.to_string();
  }
  if let Ok(value) = serde_json::from_str::<serde_json::Value>(stdout.trim()) {
    if let Some(result) = value.get("result").and_then(|v| v.as_str()) {
      let result = result.trim();
      if !result.is_empty() {
        return result.to_string();
      }
    }
  }
  format!("claude exited with status {status}")
}

/// The `claude -p` processes started by run_claude_prompt that the page may still want to stop, by the request id the page gave.
fn running_claude() -> &'static Mutex<HashMap<String, u32>> {
  static RUNNING: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();
  RUNNING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Kills the process group (Unix, where the child leads its own) or process tree (Windows) of `pid`.
#[cfg(unix)]
fn kill_pid_tree(pid: u32) {
  let _ = Command::new("kill").arg("-KILL").arg(format!("-{pid}")).status();
}

#[cfg(windows)]
fn kill_pid_tree(pid: u32) {
  let _ = Command::new("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]).status();
}

/// Stops a run_claude_prompt call the writer no longer wants (Stop in Write). The entry is removed first, which is how the call knows it was
/// stopped and answers "Stopped". A call that already finished, or has not started, is left alone.
#[tauri::command]
fn cancel_claude_prompt(request_id: String) {
  let pid = running_claude().lock().unwrap().remove(&request_id);
  if let Some(pid) = pid {
    kill_pid_tree(pid);
  }
}

/// Runs a single `claude -p` turn on the host — the desktop-app equivalent of
/// aielia's ClaudeCliLLMClient, which can't run inside a webview because it
/// needs node:child_process. `system_prompt`/`prompt` are built on the JS side by the
/// shared `buildClaudePrompt` helper (@buildaharness/aielia) so the CLI and
/// desktop front ends stay byte-for-byte consistent in how a transcript becomes a prompt;
/// this command is deliberately a dumb pipe (spawn, capture stdout/stderr, return raw
/// stdout) rather than re-parsing --output-format json itself — that parsing lives in the
/// same shared module's `parseClaudeCliOutput`, called back on the JS side, so the
/// --output-format json → reply-text logic exists in exactly one place. No --mcp-config /
/// --dangerously-skip-permissions here (matches ClaudeCliLLMClient's own callChatSync,
/// used for a tool-free plain chat turn) — file/web/shell tools aren't wired into the
/// desktop app yet (see chat-ui's App.tsx doc comment).
#[tauri::command]
async fn run_claude_prompt(
  system_prompt: String,
  prompt: String,
  model: Option<String>,
  request_id: Option<String>,
) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let claude_path = std::env::var("CLAUDE_PATH").unwrap_or_else(|_| "claude".to_string());

    // --tools "" only disables Claude Code's own built-in tools — it has no effect on MCP
    // servers, which are controlled entirely by --mcp-config/--strict-mcp-config. Without
    // an empty --mcp-config plus --strict-mcp-config, this call would silently inherit
    // whatever MCP servers happen to be configured ambiently on the host (a project
    // .mcp.json, or the user's own global Claude Code config) — see
    // claude-cli-llm-client.ts's EMPTY_MCP_CONFIG doc comment for the CLI-side version of
    // this same fix.
    let mut args: Vec<String> = vec![
      "--print".into(),
      "--output-format".into(),
      "json".into(),
      "--tools".into(),
      "".into(),
      "--no-session-persistence".into(),
      "--system-prompt".into(),
      system_prompt,
      "--mcp-config".into(),
      "{\"mcpServers\":{}}".into(),
      "--strict-mcp-config".into(),
    ];
    if let Some(m) = model {
      args.push("--model".into());
      args.push(m);
    }
    // "--" ends option parsing: a prompt that begins with "-" (or spells out "--mcp-config ...") must
    // be taken as the prompt, never as a claude option.
    args.push("--".into());
    args.push(prompt);

    // Pin cwd to the OS temp dir, never this app's own launch directory — `claude` has no
    // flag to suppress project-context loading, it infers project instructions/.mcp.json/
    // skills entirely from the process's cwd regardless of --system-prompt/--tools. See
    // claude-cli-llm-client.ts's invokeClaude for the same fix on the CLI front end.
    let mut cmd = Command::new(&claude_path);
    cmd.args(&args).current_dir(std::env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // Its own process group (pgid == pid), so cancel_claude_prompt's group kill reaches anything `claude` started too.
    #[cfg(unix)]
    {
      use std::os::unix::process::CommandExt;
      cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't run \"{claude_path}\": {e}"))?;
    if let Some(id) = &request_id {
      running_claude().lock().unwrap().insert(id.clone(), child.id());
    }
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
      let mut buf = Vec::new();
      if let Some(p) = stdout_pipe.as_mut() { let _ = p.read_to_end(&mut buf); }
      buf
    });
    let err_reader = std::thread::spawn(move || {
      let mut buf = Vec::new();
      if let Some(p) = stderr_pipe.as_mut() { let _ = p.read_to_end(&mut buf); }
      buf
    });
    let status = child.wait().map_err(|e| format!("Couldn't wait for \"{claude_path}\": {e}"))?;
    let stdout = out_reader.join().unwrap_or_default();
    let stderr = err_reader.join().unwrap_or_default();
    // cancel_claude_prompt removes the entry before it kills the process, so a missing entry here means the writer stopped this call.
    let cancelled = request_id.as_ref().map(|id| running_claude().lock().unwrap().remove(id).is_none()).unwrap_or(false);
    if cancelled {
      return Err("Stopped".to_string());
    }

    if !status.success() {
      let err = claude_failure_message(&String::from_utf8_lossy(&stdout), &String::from_utf8_lossy(&stderr), &status.to_string());
      // See run_claude_prompt_with_file_tools's matching eprintln! — same reasoning.
      eprintln!("[run_claude_prompt] {err}");
      return Err(err);
    }

    Ok(String::from_utf8_lossy(&stdout).trim().to_string())
  })
  .await
  .map_err(|e| format!("Internal error running claude: {e}"))?
}

#[derive(serde::Serialize)]
struct ShellCommandOutcome {
  /// Combined stdout+stderr, truncated to SHELL_MAX_OUTPUT_BYTES — mirrors
  /// shell-executor.ts's ShellExecutionResult shape exactly, so the frontend can hand this
  /// straight to aielia's applyPendingAction without reshaping it.
  output: String,
  exit_code: Option<i32>,
  timed_out: bool,
}

const SHELL_MAX_OUTPUT_BYTES: usize = 20_000;
/// Never the app's own full env (which could carry unrelated secrets into the command) —
/// only these, mirroring shell-executor.ts's ALLOWED_ENV_VARS. USERPROFILE is Windows' HOME.
const SHELL_ALLOWED_ENV_VARS: [&str; 4] = ["PATH", "HOME", "USERPROFILE", "LANG"];

fn truncate_output(text: String, max_bytes: usize) -> String {
  if text.len() <= max_bytes {
    return text;
  }
  let mut end = max_bytes.min(text.len());
  while end > 0 && !text.is_char_boundary(end) {
    end -= 1;
  }
  format!("{}\n… (truncated)", &text[..end])
}

/// Kills every process in `child`'s process group, not just `child` itself — the Unix
/// equivalent of shell-executor.ts's `detached: true` + `process.kill(-pid, 'SIGKILL')`. Only
/// correct because the child was spawned with `process_group(0)` (see run_shell_command below),
/// which makes it the leader of its own new process group, i.e. its pgid equals its pid; a
/// negative pid to `kill` targets the whole group instead of one process, reaching a
/// backgrounded/unwaited grandchild that plain `child.kill()` would leave running past the
/// timeout. Shells out to the `kill` binary rather than a raw `libc::kill` syscall to avoid
/// adding a new crate dependency for one call.
#[cfg(unix)]
fn kill_process_tree(child: &std::process::Child) {
  let pgid = child.id();
  let _ = Command::new("kill").arg("-KILL").arg(format!("-{pgid}")).status();
}

/// Windows has no process-group-signal equivalent to Unix's negative-pid `kill` — `taskkill`'s
/// `/T` walks and kills the whole descendant tree rooted at the given pid, and `/F` forces
/// termination, which is the closest available guarantee that a timed-out command's own child
/// processes don't survive it.
#[cfg(windows)]
fn kill_process_tree(child: &std::process::Child) {
  let _ = Command::new("taskkill").args(["/F", "/T", "/PID", &child.id().to_string()]).status();
}

/// Actually runs a previously staged, already-sandboxed command — the Rust equivalent of
/// aielia's shell-executor.ts (which can't run inside a webview because it needs
/// node:child_process). Invoked only at approval time, via the frontend's ShellCommandExecutor
/// (tauri-shell-executor.ts) passed into PersonalAssistant's `shellTools.executeCommand` — the
/// same generic resolvePendingAction path the CLI uses, just backed by a Tauri command instead
/// of a direct node:child_process.spawn call. Runs only when shell commands are allowed, `cwd` resolves
/// inside the workspace folder, and the user accepts a system dialog showing both. On timeout, kills the
/// whole process tree (see kill_process_tree above) rather than just the top-level shell —
/// parity with shell-executor.ts's `detached` + negative-pid kill, closing the gap this crate's
/// doc comments and the desktop README previously disclosed.
#[tauri::command]
async fn run_shell_command(
  app_handle: tauri::AppHandle,
  command: String,
  cwd: String,
  timeout_ms: Option<u64>,
) -> Result<ShellCommandOutcome, String> {
  tauri::async_runtime::spawn_blocking(move || {
    if !app_handle.state::<HostState>().shell_enabled() {
      return Err("The command was not run: shell commands are turned off.".to_string());
    }
    let directory = host_settings::resolve_shell_cwd(&current_workspace_root(&app_handle)?, &cwd)?;
    let message = host_settings::shell_confirmation_message(&command, &directory.to_string_lossy())?;
    {
      // One question at a time, so dialogs never stack up behind each other.
      static ASKING: Mutex<()> = Mutex::new(());
      let _asking = ASKING.try_lock().map_err(|_| "The command was not run: another command is waiting for confirmation.".to_string())?;
      if !confirm_with_user(&app_handle, "Run this command?", message, "Run") {
        return Err("The command was not run: it was declined in the system dialog.".to_string());
      }
    }
    execute_shell_command(&command, &directory, host_settings::clamp_timeout_ms(timeout_ms))
  })
  .await
  .map_err(|e| format!("Internal error running shell command: {e}"))?
}

fn execute_shell_command(command: &str, directory: &Path, timeout_ms: u64) -> Result<ShellCommandOutcome, String> {
  let timeout = std::time::Duration::from_millis(timeout_ms);

  #[cfg(unix)]
  let mut cmd = {
    use std::os::unix::process::CommandExt;
    let mut c = Command::new("/bin/sh");
    c.arg("-c").arg(command);
    // New process group with pgid == this child's own pid, so kill_process_tree's negative-pid
    // signal reaches this shell and everything it spawns, not just the shell itself.
    c.process_group(0);
    c
  };
  #[cfg(windows)]
  let mut cmd = {
    let mut c = Command::new("cmd");
    c.arg("/C").arg(command);
    c
  };

  cmd.current_dir(directory).env_clear();
  for key in SHELL_ALLOWED_ENV_VARS {
    if let Ok(value) = std::env::var(key) {
      cmd.env(key, value);
    }
  }
  // Network containment: aielia's CLI forces HTTP(S)_PROXY at a loopback allowlist proxy
  // (shell-executor.ts), deny-all by default, and tells the model that outbound network is denied.
  // The desktop has no such proxy and ignored networkAllowlist entirely, so commands had open
  // network. Until a real containment proxy exists here, point the proxy variables at a closed
  // loopback port (the discard port) so proxy-aware clients (curl, wget, pip, npm, git) fail
  // closed, matching the CLI's deny-all default. Like the CLI's, this is not a sandbox: a client
  // that ignores proxy variables is unaffected.
  for key in ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"] {
    cmd.env(key, "http://127.0.0.1:9");
  }
  cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());

  let mut child = cmd.spawn().map_err(|e| format!("Couldn't run the command: {e}"))?;
  let stdout = child.stdout.take();
  let stderr = child.stderr.take();
  // Keep at most 2x the output cap in memory; anything past that is still drained (so the command
  // never blocks on a full pipe) but discarded, so a command that floods output for the whole
  // timeout cannot exhaust memory.
  fn read_capped<R: std::io::Read>(source: Option<R>) -> String {
    use std::io::Read;
    let mut buf: Vec<u8> = Vec::new();
    if let Some(mut r) = source {
      let _ = (&mut r).take((SHELL_MAX_OUTPUT_BYTES * 2) as u64).read_to_end(&mut buf);
      let _ = std::io::copy(&mut r, &mut std::io::sink());
    }
    String::from_utf8_lossy(&buf).into_owned()
  }
  let stdout_handle = std::thread::spawn(move || read_capped(stdout));
  let stderr_handle = std::thread::spawn(move || read_capped(stderr));

  let start = std::time::Instant::now();
  let mut timed_out = false;
  let exit_status = loop {
    match child.try_wait() {
      Ok(Some(status)) => break Some(status),
      Ok(None) => {
        if start.elapsed() >= timeout {
          timed_out = true;
          kill_process_tree(&child);
          let _ = child.wait();
          break None;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
      }
      Err(_) => break None,
    }
  };

  let stdout_text = stdout_handle.join().unwrap_or_default();
  let stderr_text = stderr_handle.join().unwrap_or_default();

  Ok(ShellCommandOutcome {
    output: truncate_output(format!("{stdout_text}{stderr_text}"), SHELL_MAX_OUTPUT_BYTES),
    exit_code: if timed_out { None } else { exit_status.and_then(|s| s.code()) },
    timed_out,
  })
}

// ── Workspace-scoped file I/O (raw std::fs, not @tauri-apps/plugin-fs) ──
//
// aielia's fileTools/shellTools (read_file/list_directory/write_file/
// run_shell_command, and the .pending-actions staging both share) need real read/write
// access to `workspaceRoot` — a path chosen at runtime (the dev fallback from
// get_dev_workspace_root, or a directory the user picks via Settings), never known at
// build time. @tauri-apps/plugin-fs's capability system requires a *static* scope
// declared in capabilities/default.json ($APPLOCALDATA only, for transcripts/config/
// experience — see tauri-fs-backend.ts) — there's no way to declare a scope for "whatever
// directory gets picked later" short of a wildcard covering the whole filesystem, which
// would be a real security regression (every file the OS account can read/write becomes
// reachable from the webview's JS, not just the one workspace the user chose).
//
// So these commands bypass the fs plugin entirely and do raw std::fs I/O instead, scoped to the
// workspace folder this process holds (HostState; the page cannot name another one). The only gate is
// HostState::authorize_path (host_settings.rs, mirroring file-tools.ts's
// resolveInWorkspace/assertRealPathInWorkspace) — the same tradeoff run_claude_prompt/
// run_shell_command already made for their own custom commands. Bug this fixes: before
// this, fileTools/shellTools on desktop used tauri-fs-backend.ts (the $APPLOCALDATA-scoped
// one) directly against workspaceRoot paths, which always failed with a "forbidden path"
// error — invisible as long as claude-cli was the only backend (its file tools run inside
// a Rust-spawned Node subprocess via file-tools-mcp-server.mjs, never touching this JS
// backend at all), but broke the moment desktop could use the anthropic/openai/openrouter
// backends too, since those route file tools through the generic JS-side dispatch.

fn authorize_workspace_path(app_handle: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
  app_handle.state::<HostState>().authorize_path(&current_workspace_root(app_handle)?, path)
}

fn read_text_file(target: &Path) -> Result<Option<String>, String> {
  match std::fs::read_to_string(target) {
    Ok(contents) => Ok(Some(contents)),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(format!("Couldn't read \"{}\": {e}", target.display())),
  }
}

/// Desktop equivalent of tauri-fs-backend.ts's readTextFile: resolves `undefined` (here,
/// `None`) for a missing file rather than erroring — matches FsBackend's contract exactly.
#[tauri::command]
async fn workspace_read_text_file(app_handle: tauri::AppHandle, path: String) -> Result<Option<String>, String> {
  tauri::async_runtime::spawn_blocking(move || read_text_file(&authorize_workspace_path(&app_handle, &path)?))
    .await
    .map_err(|e| format!("Internal error reading a workspace file: {e}"))?
}

#[tauri::command]
async fn workspace_write_text_file(app_handle: tauri::AppHandle, path: String, contents: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    // stagePendingAction (file-tools.ts) calls mkdir(.pending-actions) then
    // writeTextFile(.pending-actions/<id>.json) as two separate FsBackend calls, so this
    // create_dir_all is usually a no-op by the time it runs — kept anyway so this command
    // is a correct standalone FsBackend.writeTextFile implementation on its own.
    if let Some(parent) = target.parent() {
      std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't create parent directory for \"{path}\": {e}"))?;
    }
    std::fs::write(&target, contents).map_err(|e| format!("Couldn't write \"{path}\": {e}"))
  })
  .await
  .map_err(|e| format!("Internal error writing a workspace file: {e}"))?
}

/// No-op if the file doesn't exist — matches FsBackend.removeFile's contract.
#[tauri::command]
async fn workspace_remove_file(app_handle: tauri::AppHandle, path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    match std::fs::remove_file(&target) {
      Ok(()) => Ok(()),
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
      Err(e) => Err(format!("Couldn't remove \"{path}\": {e}")),
    }
  })
  .await
  .map_err(|e| format!("Internal error removing a workspace file: {e}"))?
}

/// Recursive; no-op if the directory already exists — matches FsBackend.mkdir's contract.
#[tauri::command]
async fn workspace_mkdir(app_handle: tauri::AppHandle, path: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    std::fs::create_dir_all(&target).map_err(|e| format!("Couldn't create directory \"{path}\": {e}"))
  })
  .await
  .map_err(|e| format!("Internal error creating a workspace directory: {e}"))?
}

/// File names only, non-recursive — matches FsBackend.readDir's contract and
/// tauri-fs-backend.ts's own `.filter(e => e.isFile)` behavior exactly (list_directory
/// should list files, not subdirectory names, on either backend).
#[tauri::command]
async fn workspace_read_dir(app_handle: tauri::AppHandle, path: String) -> Result<Vec<String>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    let entries = std::fs::read_dir(&target).map_err(|e| format!("Couldn't list \"{path}\": {e}"))?;
    let mut names = Vec::new();
    for entry in entries {
      let entry = entry.map_err(|e| format!("Couldn't read a directory entry in \"{path}\": {e}"))?;
      let file_type = entry.file_type().map_err(|e| format!("Couldn't stat an entry in \"{path}\": {e}"))?;
      if file_type.is_file() {
        if let Some(name) = entry.file_name().to_str() {
          names.push(name.to_string());
        }
      }
    }
    Ok(names)
  })
  .await
  .map_err(|e| format!("Internal error listing a workspace directory: {e}"))?
}

#[derive(serde::Serialize, Debug, PartialEq)]
struct DirEntryInfo {
  name: String,
  directory: bool,
}

/// The files and folders directly inside a directory, sorted by name. A symbolic link is left out (it is neither a file nor a folder here), so
/// a listing can never lead outside the folder it started in.
fn list_dir_entries(target: &Path) -> Result<Vec<DirEntryInfo>, String> {
  let entries = std::fs::read_dir(target).map_err(|e| format!("Couldn't list \"{}\": {e}", target.display()))?;
  let mut out = Vec::new();
  for entry in entries {
    let entry = entry.map_err(|e| format!("Couldn't read a directory entry in \"{}\": {e}", target.display()))?;
    let file_type = entry.file_type().map_err(|e| format!("Couldn't stat an entry in \"{}\": {e}", target.display()))?;
    let Some(name) = entry.file_name().to_str().map(|n| n.to_string()) else { continue };
    if file_type.is_dir() {
      out.push(DirEntryInfo { name, directory: true });
    } else if file_type.is_file() {
      out.push(DirEntryInfo { name, directory: false });
    }
  }
  out.sort_by(|a, b| a.name.cmp(&b.name));
  Ok(out)
}

/// Like `workspace_read_dir`, but also lists folders and says which entry is which. Read-only. Backs Write's repository and source-folder
/// reader, which has to walk down into subfolders (`workspace_read_dir` lists files only, which is what the file tools want).
#[tauri::command]
async fn workspace_list_dir(app_handle: tauri::AppHandle, path: String) -> Result<Vec<DirEntryInfo>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    list_dir_entries(&target)
  })
  .await
  .map_err(|e| format!("Internal error listing a workspace directory: {e}"))?
}

/// `workspace_read_text_file` for a folder picked for reading (see pick_workspace_directory).
#[tauri::command]
async fn picked_folder_read_text_file(app_handle: tauri::AppHandle, folder: String, path: String) -> Result<Option<String>, String> {
  tauri::async_runtime::spawn_blocking(move || read_text_file(&app_handle.state::<HostState>().authorize_read_path(&folder, &path)?))
    .await
    .map_err(|e| format!("Internal error reading a picked file: {e}"))?
}

/// `workspace_list_dir` for a folder picked for reading.
#[tauri::command]
async fn picked_folder_list_dir(app_handle: tauri::AppHandle, folder: String, path: String) -> Result<Vec<DirEntryInfo>, String> {
  tauri::async_runtime::spawn_blocking(move || list_dir_entries(&app_handle.state::<HostState>().authorize_read_path(&folder, &path)?))
    .await
    .map_err(|e| format!("Internal error listing a picked folder: {e}"))?
}

/// Resolves symlinks and returns the canonical path — matches FsBackend.realpath's
/// contract (rejects if `path` doesn't exist). Wired as fileTools'/shellTools' backend's
/// `realpath`, which is what makes assertRealPathInWorkspace's symlink-escape defense (in
/// file-tools.ts, on the JS side) actually active for this backend instead of a silent
/// no-op — see that function's own doc comment.
#[tauri::command]
async fn workspace_realpath(app_handle: tauri::AppHandle, path: String) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let target = authorize_workspace_path(&app_handle, &path)?;
    let real = target.canonicalize().map_err(|e| format!("Couldn't resolve real path of \"{path}\": {e}"))?;
    Ok(real.to_string_lossy().to_string())
  })
  .await
  .map_err(|e| format!("Internal error resolving a workspace path: {e}"))?
}

/// Resolves `hostname` to its IP addresses — backs fetch_url's SSRF guard (web-tools.ts's
/// assertPublicHttpUrl) on desktop, where the guard's default resolver (`node:dns/promises`)
/// doesn't exist at all — a webview has no DNS API exposed to its JS, of any kind. Without
/// this, fetch_url doesn't degrade gracefully so much as never work at all on desktop: every
/// call throws before the fetch itself even happens. `ToSocketAddrs` needs a port to resolve
/// against; `:0` is a placeholder — only the resolved IP addresses are used here, never the
/// port.
#[tauri::command]
async fn dns_lookup(hostname: String) -> Result<Vec<String>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    use std::net::ToSocketAddrs;
    let addrs = format!("{hostname}:0")
      .to_socket_addrs()
      .map_err(|e| format!("Couldn't resolve \"{hostname}\": {e}"))?;
    Ok(addrs.map(|addr| addr.ip().to_string()).collect())
  })
  .await
  .map_err(|e| format!("Internal error during DNS resolution: {e}"))?
}

// ── OS-keychain-backed apiKey storage (T7) ──
//
// Scoped to `apiKey` only, per the review's own framing (§5.3) that it's materially
// higher-value than authToken/braveApiKey — a real Anthropic/OpenAI/OpenRouter provider key,
// not a self-hosted proxy token. No new Cargo dependency was added for this (no `keyring`
// crate) — this sandbox has neither `cargo`/`rustc` on PATH nor working access to crates.io
// (confirmed: a direct crates.io request returns HTTP 403 here), so a new dependency could
// not be fetched or have its Cargo.lock entry regenerated and verified to even compile. This
// mirrors T5's own precedent of shelling out to existing OS binaries (`kill`/`taskkill`)
// rather than adding a crate — the same tradeoff, just for keychain access instead of
// process-group signaling.
// Storage identifier, not a display name: renaming it would orphan API keys users already saved.
const KEYCHAIN_SERVICE: &str = "com.buildaharness.assistant";
const KEYCHAIN_ACCOUNT: &str = "apiKey";

/// macOS: shells out to `/usr/bin/security`'s generic-password keychain item commands.
/// Known limitation: `-w <secret>` passes the secret as a CLI argument, briefly visible to
/// other processes on the same machine via `ps`/`/proc` — an inherent gap versus calling the
/// Keychain Services C API directly (which the `security-framework`/`keyring` crates do), and
/// the direct tradeoff of shelling out instead of adding that crate dependency (see module
/// doc comment above). Still a strict improvement over a permanently-resident plaintext file.
#[cfg(target_os = "macos")]
fn keychain_set_impl(secret: &str) -> Result<(), String> {
  let status = Command::new("security")
    .args(["add-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", KEYCHAIN_SERVICE, "-w", secret, "-U"])
    .status()
    .map_err(|e| format!("Couldn't run \"security\": {e}"))?;
  if status.success() { Ok(()) } else { Err(format!("\"security add-generic-password\" exited with {status}")) }
}

#[cfg(target_os = "macos")]
fn keychain_get_impl() -> Result<Option<String>, String> {
  let output = Command::new("security")
    .args(["find-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", KEYCHAIN_SERVICE, "-w"])
    .output()
    .map_err(|e| format!("Couldn't run \"security\": {e}"))?;
  // A nonzero exit here means "no matching item" (errSecItemNotFound), the overwhelmingly
  // common non-error outcome (nothing saved yet) — matches FsBackend.readTextFile's contract
  // of `None` for "missing", not an `Err`.
  if !output.status.success() {
    return Ok(None);
  }
  Ok(Some(String::from_utf8_lossy(&output.stdout).trim_end_matches('\n').to_string()))
}

#[cfg(target_os = "macos")]
fn keychain_delete_impl() -> Result<(), String> {
  // Not-found is treated as success too (no-op) — matches workspace_remove_file's contract.
  let _ = Command::new("security").args(["delete-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", KEYCHAIN_SERVICE]).status();
  Ok(())
}

/// Linux: shells out to `secret-tool` (libsecret-tools), which talks to whatever Secret
/// Service provider is running (gnome-keyring, KWallet's compat shim, etc.) over D-Bus. The
/// secret is piped over stdin rather than passed as a `-w`-style argument (unlike the macOS
/// path above) — `secret-tool store` is specifically designed to read the secret from stdin,
/// so this path doesn't share macOS's ps-visibility caveat.
#[cfg(target_os = "linux")]
fn keychain_set_impl(secret: &str) -> Result<(), String> {
  use std::io::Write;
  let mut child = Command::new("secret-tool")
    .args(["store", "--label", "Aielia API key", "service", KEYCHAIN_SERVICE, "account", KEYCHAIN_ACCOUNT])
    .stdin(Stdio::piped())
    .spawn()
    .map_err(|e| format!("Couldn't run \"secret-tool\" (is libsecret-tools installed, and a Secret Service provider running?): {e}"))?;
  child
    .stdin
    .take()
    .expect("piped stdin")
    .write_all(secret.as_bytes())
    .map_err(|e| format!("Couldn't write the secret to \"secret-tool\": {e}"))?;
  let status = child.wait().map_err(|e| format!("Couldn't wait on \"secret-tool\": {e}"))?;
  if status.success() { Ok(()) } else { Err(format!("\"secret-tool store\" exited with {status}")) }
}

#[cfg(target_os = "linux")]
fn keychain_get_impl() -> Result<Option<String>, String> {
  let output = Command::new("secret-tool")
    .args(["lookup", "service", KEYCHAIN_SERVICE, "account", KEYCHAIN_ACCOUNT])
    .output()
    .map_err(|e| format!("Couldn't run \"secret-tool\" (is libsecret-tools installed, and a Secret Service provider running?): {e}"))?;
  if !output.status.success() || output.stdout.is_empty() {
    return Ok(None);
  }
  Ok(Some(String::from_utf8_lossy(&output.stdout).to_string()))
}

#[cfg(target_os = "linux")]
fn keychain_delete_impl() -> Result<(), String> {
  let _ = Command::new("secret-tool").args(["clear", "service", KEYCHAIN_SERVICE, "account", KEYCHAIN_ACCOUNT]).status();
  Ok(())
}

/// Windows has no equivalent CLI to macOS's `security`/Linux's `secret-tool` that can both
/// write *and read back* a Credential Manager secret — `cmdkey` can create a generic
/// credential but has no read-back command at all (by design; it's meant for Windows' own
/// SSO use, not scriptable secret storage). Absent a new crate dependency (see module doc
/// comment), the closest available OS-native equivalent is DPAPI
/// (`ProtectedData.Protect`/`Unprotect`, `CurrentUser` scope) via a `powershell` shell-out —
/// the same primitive Credential Manager itself is built on, tying the ciphertext to this OS
/// user account, just stored in our own file under `%LOCALAPPDATA%` rather than inside the
/// Credential Manager vault proper. Documented here as a deliberate, disclosed platform
/// difference, not a silent one — see this task's implementation note in the plan doc.
/// The secret is passed via an environment variable, not interpolated into the PowerShell
/// script text, specifically so a secret containing a quote/backtick/`$(...)` can't break out
/// of script-string quoting into command injection.
#[cfg(target_os = "windows")]
fn keychain_file_path() -> Result<PathBuf, String> {
  let local_app_data = std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA is not set".to_string())?;
  // Folder name kept as-is on purpose: it already holds users' stored keys (renaming would orphan them).
  let dir = PathBuf::from(local_app_data).join("buildaharness-assistant");
  std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the keychain directory: {e}"))?;
  Ok(dir.join("apikey.dpapi"))
}

#[cfg(target_os = "windows")]
fn keychain_set_impl(secret: &str) -> Result<(), String> {
  let path = keychain_file_path()?;
  let script = "$bytes = [System.Text.Encoding]::UTF8.GetBytes($env:BAH_KEYCHAIN_SECRET); \
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); \
    [System.IO.File]::WriteAllBytes($env:BAH_KEYCHAIN_PATH, $enc)";
  let status = Command::new("powershell")
    .args(["-NoProfile", "-NonInteractive", "-Command", script])
    .env("BAH_KEYCHAIN_SECRET", secret)
    .env("BAH_KEYCHAIN_PATH", path.to_string_lossy().to_string())
    .status()
    .map_err(|e| format!("Couldn't run \"powershell\": {e}"))?;
  if status.success() { Ok(()) } else { Err(format!("DPAPI protect via powershell exited with {status}")) }
}

#[cfg(target_os = "windows")]
fn keychain_get_impl() -> Result<Option<String>, String> {
  let path = keychain_file_path()?;
  if !path.exists() {
    return Ok(None);
  }
  let script = "$enc = [System.IO.File]::ReadAllBytes($env:BAH_KEYCHAIN_PATH); \
    $bytes = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); \
    [System.Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($bytes))";
  let output = Command::new("powershell")
    .args(["-NoProfile", "-NonInteractive", "-Command", script])
    .env("BAH_KEYCHAIN_PATH", path.to_string_lossy().to_string())
    .output()
    .map_err(|e| format!("Couldn't run \"powershell\": {e}"))?;
  if !output.status.success() {
    return Err(format!("DPAPI unprotect via powershell failed: {}", String::from_utf8_lossy(&output.stderr).trim()));
  }
  Ok(Some(String::from_utf8_lossy(&output.stdout).to_string()))
}

#[cfg(target_os = "windows")]
fn keychain_delete_impl() -> Result<(), String> {
  let path = keychain_file_path()?;
  match std::fs::remove_file(&path) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(format!("Couldn't remove the keychain file: {e}")),
  }
}

/// Stores (creating or overwriting) the apiKey secret in the OS keychain. Called by
/// tauri-config-store.ts's `save()` whenever a patch touches `apiKey`, and by its `load()`
/// when migrating a pre-existing plaintext value — never a silent fallback to plaintext on
/// failure, per this task's own requirement: a keychain-access error propagates to the
/// frontend as a rejected promise instead.
#[tauri::command]
async fn keychain_set_api_key(secret: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || keychain_set_impl(&secret))
    .await
    .map_err(|e| format!("Internal error setting the keychain secret: {e}"))?
}

#[tauri::command]
async fn keychain_get_api_key() -> Result<Option<String>, String> {
  tauri::async_runtime::spawn_blocking(keychain_get_impl)
    .await
    .map_err(|e| format!("Internal error getting the keychain secret: {e}"))?
}

#[tauri::command]
async fn keychain_delete_api_key() -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(keychain_delete_impl)
    .await
    .map_err(|e| format!("Internal error deleting the keychain secret: {e}"))?
}

/// Regression coverage for the T7 gap, Linux path only (this dev sandbox's own platform) —
/// mirrors shell_process_group_tests' precedent of testing the one platform path this
/// environment can actually exercise. Skips itself (rather than failing) when `secret-tool`
/// isn't on PATH or no Secret Service provider answers, since neither is guaranteed present
/// in every CI/dev environment this crate might be built in — the same "don't fail on an
/// absent optional runtime dependency" spirit as check_claude_available's `Ok(false)` for a
/// missing `claude` binary, just surfaced as a skip message instead of a boolean here since
/// this is a test, not a user-facing health check.
#[cfg(all(test, target_os = "linux"))]
mod keychain_tests {
  use super::{keychain_delete_impl, keychain_get_impl, keychain_set_impl, Command};

  fn secret_service_available() -> bool {
    Command::new("secret-tool").arg("--version").status().map(|s| s.success()).unwrap_or(false)
  }

  #[test]
  fn set_then_get_then_delete_round_trips_through_secret_tool() {
    if !secret_service_available() {
      eprintln!("skipping: secret-tool not available / no Secret Service provider running");
      return;
    }
    let probe = format!("bah-test-secret-{}", std::process::id());
    keychain_set_impl(&probe).expect("keychain_set_impl should succeed");
    assert_eq!(keychain_get_impl().expect("keychain_get_impl should succeed"), Some(probe));
    keychain_delete_impl().expect("keychain_delete_impl should succeed");
    assert_eq!(keychain_get_impl().expect("keychain_get_impl should succeed after delete"), None);
  }
}

#[cfg(all(test, unix))]
mod shell_process_group_tests {
  use super::{kill_process_tree, Command};
  use std::io::{BufRead, BufReader};
  use std::os::unix::process::CommandExt;
  use std::process::Stdio;

  fn process_alive(pid: u32) -> bool {
    Command::new("kill").arg("-0").arg(pid.to_string()).status().map(|s| s.success()).unwrap_or(false)
  }

  /// Regression test for the T5 gap: mirrors shell-executor.test.ts's own coverage for the CLI's
  /// process-group kill. Spawns a shell that backgrounds a long-running grandchild (`sleep 30 &`)
  /// and exits immediately on its own — before this fix, killing only the top-level shell process
  /// left that grandchild running past the shell's own exit, let alone past a timeout.
  #[test]
  fn kill_process_tree_terminates_a_backgrounded_grandchild() {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c").arg("sleep 30 & echo $!");
    // Mirrors run_shell_command's own process_group(0) call — the grandchild inherits the same
    // new process group, which is what makes the group-wide kill below reach it.
    cmd.process_group(0);
    cmd.stdout(Stdio::piped());
    let mut child = cmd.spawn().expect("failed to spawn test shell");

    // Read only the one pid line, not to EOF — the backgrounded grandchild inherits the same
    // stdout pipe, so it stays open (and read_to_string would block for the grandchild's whole
    // 30s lifetime) even after the shell itself has exited.
    let stdout = child.stdout.take().expect("piped stdout");
    let mut grandchild_pid_line = String::new();
    BufReader::new(stdout).read_line(&mut grandchild_pid_line).expect("failed to read grandchild pid");
    let grandchild_pid: u32 = grandchild_pid_line.trim().parse().expect("grandchild pid should be numeric");

    // The shell itself backgrounds `sleep 30` and returns right away, so it exits well before
    // the grandchild does — same shape as a timed-out command whose own child outlives it.
    let _ = child.wait();
    assert!(process_alive(grandchild_pid), "grandchild should still be running before the group kill");

    kill_process_tree(&child);
    std::thread::sleep(std::time::Duration::from_millis(200));
    assert!(!process_alive(grandchild_pid), "grandchild should be terminated by the process-group kill");
  }
}

#[cfg(test)]
mod workspace_fs_tests {
  use super::host_settings::assert_within_workspace;
  use std::fs;

  #[test]
  fn allows_a_path_inside_the_workspace() {
    let dir = std::env::temp_dir().join(format!("waw-test-{}", std::process::id()));
    fs::create_dir_all(dir.join("sub")).unwrap();
    let root = dir.to_str().unwrap();
    assert!(assert_within_workspace(root, &format!("{root}/sub/file.txt")).is_ok());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn lists_files_and_folders_and_leaves_out_links() {
    use super::{list_dir_entries, DirEntryInfo};
    let dir = std::env::temp_dir().join(format!("waw-list-{}", std::process::id()));
    fs::remove_dir_all(&dir).ok();
    fs::create_dir_all(dir.join("sub")).unwrap();
    fs::write(dir.join("b.txt"), "x").unwrap();
    fs::write(dir.join("a.txt"), "x").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("/etc", dir.join("link")).unwrap();
    let listed = list_dir_entries(&dir).unwrap();
    assert_eq!(listed, vec![
      DirEntryInfo { name: "a.txt".into(), directory: false },
      DirEntryInfo { name: "b.txt".into(), directory: false },
      DirEntryInfo { name: "sub".into(), directory: true },
    ]);
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn rejects_a_path_outside_the_workspace_via_traversal() {
    let dir = std::env::temp_dir().join(format!("waw-test-outside-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let root = dir.to_str().unwrap();
    let escaped = format!("{root}/../etc/passwd");
    assert!(assert_within_workspace(root, &escaped).is_err());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn rejects_a_symlink_that_escapes_the_workspace() {
    let base = std::env::temp_dir().join(format!("waw-test-symlink-{}", std::process::id()));
    let root = base.join("workspace");
    let outside = base.join("outside");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(&outside).unwrap();
    let link = root.join("escape");
    std::os::unix::fs::symlink(&outside, &link).unwrap();

    let root_str = root.to_str().unwrap();
    let escape_str = link.join("secret.txt").to_str().unwrap().to_string();
    assert!(assert_within_workspace(root_str, &escape_str).is_err());
    fs::remove_dir_all(&base).ok();
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_window_state::Builder::default().build())
    .invoke_handler(tauri::generate_handler![
      run_claude_prompt,
      cancel_claude_prompt,
      run_claude_prompt_with_file_tools,
      run_shell_command,
      resolve_workspace_root,
      choose_workspace_directory,
      set_shell_enabled,
      check_claude_available,
      get_env_llm_backend,
      pick_workspace_directory,
      workspace_read_text_file,
      workspace_write_text_file,
      workspace_remove_file,
      workspace_mkdir,
      workspace_read_dir,
      workspace_list_dir,
      workspace_realpath,
      picked_folder_read_text_file,
      picked_folder_list_dir,
      dns_lookup,
      keychain_set_api_key,
      keychain_get_api_key,
      keychain_delete_api_key,
      mail_keychain::mail_secret_set,
      mail_keychain::mail_secret_get,
      mail_keychain::mail_secret_delete,
      mail_net::mail_register_host,
      mail_net::mail_oauth_sign_in,
      mail_net::mail_sign_out,
      mail_net::mail_list_folders,
      mail_net::mail_list_messages,
      mail_imap::mail_imap_set_password,
      mail_imap::mail_imap_clear_password,
      mail_imap::mail_imap_run,
      mail_imap::mail_smtp_send,
      mail_cache::mail_cache_upsert_folders,
      mail_cache::mail_cache_upsert_threads,
      mail_cache::mail_cache_upsert_messages,
      mail_cache::mail_cache_delete_messages,
      mail_cache::mail_cache_delete_threads,
      mail_cache::mail_cache_get_folders,
      mail_cache::mail_cache_get_message,
      mail_cache::mail_cache_get_thread,
      mail_cache::mail_cache_query_messages,
      mail_cache::mail_cache_list_threads,
      mail_cache::mail_cache_get_sync_token,
      mail_cache::mail_cache_set_sync_token,
      mail_cache::mail_cache_clear_account,
      mail_local_apple::mail_local_discover,
      mail_local_apple::mail_local_mailboxes,
      mail_local_apple::mail_local_messages,
      mail_local_apple::mail_local_message,
      mail_local_apple::mail_local_recipients,
      mail_local_apple::mail_local_state,
      mail_local_apple::mail_local_states,
      mail_local_apple::mail_local_body,
      mail_local_script::mail_local_script,
      mail_local_script::mail_local_open_privacy_settings,
      mail_local_script::mail_local_reveal_app,
      mail_local_script::mail_local_restart_app,
      mail_monitor::email_monitor_enabled,
      mail_monitor::email_monitor_log,
      mail_sso::mail_sso_availability,
      mail_sso::mail_sso_acquire
    ])
    .manage(mail_cache::MailCacheState::default())
    .manage(mail_local_apple::LocalMailState::default())
    .setup(|app| {
      // Next to the local data folder, not inside it: the page's filesystem scope covers that folder.
      let data_dir = app.path().app_local_data_dir()?;
      let host_dir = data_dir.with_file_name(format!("{}.host", app.config().identifier));
      app.manage(HostState::load(host_dir)?);
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}

#[cfg(test)]
mod staged_action_tests {
  use super::find_staged_action;
  use std::fs;
  use std::time::{Duration, SystemTime};

  fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("staged-{name}-{}", std::process::id()));
    fs::remove_dir_all(&dir).ok();
    fs::create_dir_all(dir.join(".pending-actions")).unwrap();
    dir
  }

  fn long_ago() -> SystemTime {
    SystemTime::now() - Duration::from_secs(60)
  }

  fn id_of(record: &str) -> String {
    serde_json::from_str::<serde_json::Value>(record).unwrap()["id"].as_str().unwrap().to_string()
  }

  #[test]
  fn returns_the_chain_head_not_whichever_file_read_dir_lists_first() {
    let dir = scratch("head");
    // Written later-staged first and named so that any listing order puts the later record somewhere in the scan.
    for (name, id, staged_at) in [("a.json", "late", "2026-01-01T00:00:02.000Z"), ("b.json", "head", "2026-01-01T00:00:01.000Z"), ("c.json", "mid", "2026-01-01T00:00:01.500Z")] {
      fs::write(dir.join(".pending-actions").join(name), format!(r#"{{"id":"{id}","stagedAt":"{staged_at}","kind":"shell","command":"x"}}"#)).unwrap();
    }
    assert_eq!(id_of(&find_staged_action(&dir, long_ago()).unwrap()), "head");
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn skips_an_unparseable_record_instead_of_ending_the_scan() {
    let dir = scratch("bad");
    fs::write(dir.join(".pending-actions/a.json"), "{ half written").unwrap();
    fs::write(dir.join(".pending-actions/b.json"), r#"{"id":"ok","stagedAt":"2026-01-01T00:00:01.000Z"}"#).unwrap();
    assert_eq!(id_of(&find_staged_action(&dir, long_ago()).unwrap()), "ok");
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn ignores_records_older_than_the_call_and_non_json_files() {
    let dir = scratch("old");
    fs::write(dir.join(".pending-actions/a.json"), r#"{"id":"old","stagedAt":"2026-01-01T00:00:01.000Z"}"#).unwrap();
    fs::write(dir.join(".pending-actions/notes.txt"), "x").unwrap();
    // The call "started" an hour from now, so the file just written predates it.
    assert!(find_staged_action(&dir, SystemTime::now() + Duration::from_secs(3600)).is_none());
    fs::remove_dir_all(&dir).ok();
  }

  // A record written with the shared v2 approval format (`formatVersion: 2`, the `basis`, `shown` and `fingerprint` fields): the scan
  // is format-agnostic, so it must find it by the same rules as a v1 record and hand back the raw text with every field intact.
  const V2_WRITE: &str = r#"{"id":"w2","stagedAt":"2026-01-01T00:00:01.000Z","formatVersion":2,"kind":"write","path":"a.txt","content":"hi","basis":{"trust":"trusted_by_conversation"},"shown":"write a.txt","fingerprint":"abc123"}"#;
  const V1_SHELL: &str = r#"{"id":"s1","stagedAt":"2026-01-01T00:00:00.500Z","kind":"shell","command":"ls","nextPendingActionId":"w2"}"#;

  #[test]
  fn finds_a_v2_record_and_returns_its_raw_text_unchanged() {
    let dir = scratch("v2");
    fs::write(dir.join(".pending-actions/w2.json"), V2_WRITE).unwrap();
    let found = find_staged_action(&dir, long_ago()).unwrap();
    assert_eq!(found, V2_WRITE);
    let value: serde_json::Value = serde_json::from_str(&found).unwrap();
    assert_eq!(value["formatVersion"], 2);
    assert_eq!(value["basis"]["trust"], "trusted_by_conversation");
    assert_eq!(value["shown"], "write a.txt");
    assert_eq!(value["fingerprint"], "abc123");
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn picks_the_chain_head_in_a_mixed_v1_and_v2_folder_whichever_is_first() {
    // v1 head, v2 second link.
    let dir = scratch("mixed-a");
    fs::write(dir.join(".pending-actions/a.json"), V2_WRITE).unwrap();
    fs::write(dir.join(".pending-actions/b.json"), V1_SHELL).unwrap();
    assert_eq!(id_of(&find_staged_action(&dir, long_ago()).unwrap()), "s1");
    fs::remove_dir_all(&dir).ok();
    // v2 head, v1 second link.
    let dir = scratch("mixed-b");
    let v2_first = V2_WRITE.replace("2026-01-01T00:00:01.000Z", "2026-01-01T00:00:00.100Z");
    fs::write(dir.join(".pending-actions/a.json"), V1_SHELL).unwrap();
    fs::write(dir.join(".pending-actions/b.json"), &v2_first).unwrap();
    assert_eq!(find_staged_action(&dir, long_ago()).unwrap(), v2_first);
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn a_v2_record_beside_a_corrupt_file_and_a_non_json_file_is_still_found() {
    let dir = scratch("v2-noise");
    fs::write(dir.join(".pending-actions/a.json"), "{ half written").unwrap();
    fs::write(dir.join(".pending-actions/notes.txt"), V1_SHELL).unwrap();
    fs::write(dir.join(".pending-actions/w2.json"), V2_WRITE).unwrap();
    assert_eq!(find_staged_action(&dir, long_ago()).unwrap(), V2_WRITE);
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn none_when_there_is_no_pending_actions_directory() {
    let dir = std::env::temp_dir().join(format!("staged-none-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    assert!(find_staged_action(&dir, long_ago()).is_none());
    fs::remove_dir_all(&dir).ok();
  }
}

#[cfg(test)]
mod claude_failure_message_tests {
  use super::claude_failure_message;

  #[test]
  fn prefers_stderr_then_the_json_result_then_the_status() {
    assert_eq!(claude_failure_message("{\"is_error\":true,\"result\":\"ignored\"}", " boom \n", "exit status: 1"), "boom");
    assert_eq!(claude_failure_message("{\"is_error\":true,\"result\":\"Not logged in · Please run /login\"}", "", "exit status: 1"), "Not logged in · Please run /login");
    assert_eq!(claude_failure_message("not json", "", "exit status: 2"), "claude exited with status exit status: 2");
    assert_eq!(claude_failure_message("", "", "exit status: 1"), "claude exited with status exit status: 1");
  }
}

#[cfg(all(test, unix))]
mod cancel_claude_prompt_tests {
  use super::{cancel_claude_prompt, run_claude_prompt, running_claude};
  use std::os::unix::fs::PermissionsExt;
  use std::time::{Duration, Instant};

  // CLAUDE_PATH is process-wide, so one test sets it for both cases and they run in sequence.
  fn fake_claude(body: &str) -> String {
    let dir = std::env::temp_dir().join(format!("fake-claude-{}-{}", std::process::id(), body.len()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("claude");
    std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path.to_string_lossy().to_string()
  }

  fn run(id: &str) -> std::thread::JoinHandle<Result<String, String>> {
    let id = id.to_string();
    std::thread::spawn(move || tauri::async_runtime::block_on(run_claude_prompt("s".into(), "p".into(), None, Some(id))))
  }

  #[test]
  fn stopping_a_running_call_ends_the_process_and_answers_stopped_while_a_finished_call_is_untouched() {
    std::env::set_var("CLAUDE_PATH", fake_claude("sleep 30"));
    let started = Instant::now();
    let handle = run("slow");
    let waited = Instant::now();
    while !running_claude().lock().unwrap().contains_key("slow") {
      assert!(waited.elapsed() < Duration::from_secs(5), "the call never registered");
      std::thread::sleep(Duration::from_millis(20));
    }
    cancel_claude_prompt("slow".to_string());
    assert_eq!(handle.join().unwrap(), Err("Stopped".to_string()));
    assert!(started.elapsed() < Duration::from_secs(10), "the process was not ended");
    assert!(running_claude().lock().unwrap().is_empty());

    std::env::set_var("CLAUDE_PATH", fake_claude("echo '{\"result\":\"hi\"}'"));
    assert!(run("quick").join().unwrap().unwrap().contains("hi"));
    cancel_claude_prompt("quick".to_string()); // already finished: nothing to stop
    assert!(running_claude().lock().unwrap().is_empty());
  }
}

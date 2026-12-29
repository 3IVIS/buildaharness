use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::SystemTime;
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

mod actions;
mod background;
use actions::{Action, ActionStore};
mod host_settings;
use host_settings::{HostState, WorkspaceInfo};
mod http_bridge;
mod routine_files;
mod net_guard;
mod secrets;
mod window_fit;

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

/// The name the tool server script is bundled under (tauri.conf.json `bundle.resources`).
const MCP_SERVER_RESOURCE: &str = "file-tools-mcp-server.mjs";

/// The tool server script `node` runs. A development build reads the source; a released app runs only the copy bundled
/// with it, never a path from the machine that built it, which someone on this machine might be able to create.
fn file_tools_mcp_server_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
  if cfg!(debug_assertions) {
    return dev_file_tools_mcp_server_path();
  }
  let dir = app_handle.path().resource_dir().map_err(|e| format!("Couldn't find the app's resources: {e}"))?;
  let path = dir.join(MCP_SERVER_RESOURCE);
  if !path.is_file() {
    return Err(format!("The app is missing its tool server ({MCP_SERVER_RESOURCE})."));
  }
  // `node` does not read the `\\?\` form Windows can answer with.
  let text = path.to_string_lossy();
  Ok(text.strip_prefix(r"\\?\").map(PathBuf::from).unwrap_or_else(|| path.clone()))
}

/// Where `claude` runs, set at start-up to a folder of the app's own.
static CLAUDE_CWD: OnceLock<PathBuf> = OnceLock::new();

/// A folder only this user can write. `claude` reads project instructions and settings (hooks, which run commands) from
/// its folder, so the shared temp folder would let another user of the machine run code as this one.
fn claude_cwd() -> Result<PathBuf, String> {
  let dir = CLAUDE_CWD.get_or_init(|| {
    let mut bytes = [0u8; 16];
    let _ = getrandom::getrandom(&mut bytes);
    let name: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    std::env::temp_dir().join(format!("aielia-claude-{name}"))
  });
  let fail = |e: std::io::Error| format!("Couldn't prepare the folder claude runs in: {e}");
  std::fs::create_dir_all(dir).map_err(fail)?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(fail)?;
  }
  Ok(dir.clone())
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

/// Opens the system's print panel for the app's window, where a PDF can be saved. The webview has no `window.print` of its own on macOS.
/// `title` is the file name the panel offers.
#[tauri::command]
fn print_window(window: tauri::WebviewWindow, title: String) -> Result<(), String> {
  #[cfg(target_os = "macos")]
  {
    window
      .with_webview(move |webview| print_with_margins(webview.inner(), &title))
      .map_err(|e| format!("Could not print: {e}"))
  }
  #[cfg(not(target_os = "macos"))]
  {
    let _ = title;
    window.print().map_err(|e| format!("Could not print: {e}"))
  }
}

/// The margin around a printed page, in points (about 18 mm).
#[cfg(target_os = "macos")]
const PRINT_MARGIN: f64 = 51.0;

/// Tauri's own `print` sets every margin to zero, which puts the text against the paper's edge, so the operation is made here.
#[cfg(target_os = "macos")]
fn print_with_margins(webview: *mut std::ffi::c_void, title: &str) {
  use objc2::{msg_send, rc::Retained};
  use objc2_app_kit::NSPrintInfo;
  use objc2_foundation::NSString;
  use objc2_web_kit::WKWebView;

  // Safety: Tauri hands over the window's live WKWebView and runs this on the main thread.
  unsafe {
    let webview: &WKWebView = &*webview.cast();
    let Some(window) = webview.window() else { return };
    // A copy, so the margins do not change what other printing on this computer is set to.
    let info: Retained<NSPrintInfo> = msg_send![&*NSPrintInfo::sharedPrintInfo(), copy];
    info.setTopMargin(PRINT_MARGIN);
    info.setRightMargin(PRINT_MARGIN);
    info.setBottomMargin(PRINT_MARGIN);
    info.setLeftMargin(PRINT_MARGIN);
    let operation = webview.printOperationWithPrintInfo(&info);
    operation.setJobTitle(Some(&NSString::from_str(title)));
    operation.setCanSpawnSeparateThread(true);
    operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(&window, None, None, std::ptr::null_mut());
  }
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
  // A window closed to the tray (routines) is hidden: a dialog over it may never be seen.
  background::show_main(app_handle);
  if let Some(window) = app_handle.get_webview_window("main") {
    dialog = dialog.parent(&window);
  }
  dialog.blocking_show()
}

/// A question about an action Aielia is about to take, one at a time, so dialogs never stack up behind each other.
fn confirm_action(app_handle: &tauri::AppHandle, title: &str, message: &str, accept: &str) -> Result<bool, String> {
  static ASKING: Mutex<()> = Mutex::new(());
  let _asking = ASKING.try_lock().map_err(|_| {
    // bring the question that is waiting back into view
    background::show_main(app_handle);
    "Nothing was done: another action is waiting for confirmation.".to_string()
  })?;
  Ok(confirm_with_user(app_handle, title, message.to_string(), accept))
}

/// The workspace folder used until the user chooses one. A development build uses the monorepo it was built from; a
/// released app has no such folder, so it uses one of its own next to the app's data folder (see default_workspace).
fn fallback_workspace_root(app_handle: &tauri::AppHandle) -> Result<String, String> {
  let data_dir = app_handle.path().app_local_data_dir().map_err(|e| format!("Couldn't find the app's data folder: {e}"))?;
  let checkout = if cfg!(debug_assertions) { dev_workspace_root().ok() } else { None };
  host_settings::default_workspace(checkout, &data_dir)
}

fn current_workspace_root(app_handle: &tauri::AppHandle) -> Result<String, String> {
  app_handle.state::<HostState>().workspace_root(|| fallback_workspace_root(app_handle))
}

/// The workspace folder in force. `requested` is the one in the page's settings: it applies if it was just picked in
/// Settings, or, for settings saved by an earlier version, after one confirmation. See HostState::resolve_workspace.
#[tauri::command]
async fn resolve_workspace_root(app_handle: tauri::AppHandle, requested: Option<String>) -> Result<WorkspaceInfo, String> {
  tauri::async_runtime::spawn_blocking(move || {
    app_handle.state::<HostState>().resolve_workspace(requested.as_deref(), || fallback_workspace_root(&app_handle), |folder| {
      confirm_with_user(
        &app_handle,
        "Confirm workspace folder",
        format!("Keep using this folder as Aielia's workspace? Aielia can read and write files in it.\n\n{}", host_settings::one_line(folder)),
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
  let mut earliest: Option<(serde_json::Value, String)> = None;
  for (record, contents) in fresh_records(workspace_root, since) {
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

/// Every record written to `.pending-actions/` since the call started, parsed and as written.
fn fresh_records(workspace_root: &Path, since: SystemTime) -> Vec<(serde_json::Value, String)> {
  let mut found = Vec::new();
  let Ok(entries) = std::fs::read_dir(workspace_root.join(".pending-actions")) else { return found };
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
    found.push((record, contents));
  }
  found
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
/// command happens later, via execute_action below, once the user approves. Uses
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
    let mcp_server_path = file_tools_mcp_server_path(&app_handle)?;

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
      // Only the user's own settings: a project's settings in the working folder can name hooks, which run commands.
      "--setting-sources".into(),
      "user".into(),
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

    // claude's own cwd is the app's private folder, as on the tool-free path: the file tools are scoped to
    // workspace_root by WORKSPACE_ROOT above, and the cwd only decides what claude loads for itself.
    let mut child = Command::new(&claude_path)
      .args(&args)
      .current_dir(claude_cwd()?)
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

    // What the tool server staged is registered here, so approving it carries out what was staged.
    let actions = app_handle.state::<ActionStore>();
    for (record, _) in fresh_records(&workspace_root, call_started_at) {
      let Some(id) = record.get("id").and_then(|v| v.as_str()).map(str::to_string) else { continue };
      let Ok(action) = serde_json::from_value::<Action>(record) else { continue };
      if let Err(e) = actions.register(&id, action) {
        eprintln!("[run_claude_prompt_with_file_tools] {e}");
      }
    }
    let staged_action = find_staged_action(&workspace_root, call_started_at);
    Ok(ToolCallOutcome { stdout: final_result_line.unwrap_or_default(), staged_action })
  })
  .await
  .map_err(|e| format!("Internal error running claude: {e}"))?
}

/// For a `claude` too old to know `--setting-sources`. The same words as CLAUDE_TOO_OLD in runtime's claude-cli-protocol.ts, which the page matches.
const CLAUDE_TOO_OLD: &str = "Your `claude` command is too old for this app: it does not know --setting-sources. Update Claude Code (run `claude update`), then try again.";

/// What to report when `claude` exits with a failure. With `--output-format json` the CLI reports some failures (a logged-out session:
/// "Not logged in · Please run /login") as `{"is_error":true,"result":"..."}` on stdout and leaves stderr empty, so reading stderr alone lost the
/// reason. Order: stderr, then the `result` in the JSON on stdout, then the exit status. Mirrors `claudeFailureMessage` in aielia's claude-cli-prompt.ts.
fn claude_failure_message(stdout: &str, stderr: &str, status: &str) -> String {
  let err = stderr.trim();
  // Not retried without the flag: it is what keeps a folder's project settings, and their hooks, out.
  if err.contains("unknown option") && err.contains("--setting-sources") {
    return CLAUDE_TOO_OLD.to_string();
  }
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
  let _ = Command::new("kill").args(["-KILL", "--"]).arg(format!("-{pid}")).status();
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
/// used for a tool-free plain chat turn); a turn with tools goes through run_claude_prompt_with_file_tools.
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
      // Only the user's own settings: a project's settings in the working folder can name hooks, which run commands.
      "--setting-sources".into(),
      "user".into(),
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

    // The cwd is a private folder, never this app's launch directory or the shared temp folder: `claude` has no flag to
    // suppress project-context loading, it infers it from the cwd regardless of --system-prompt/--tools. See
    // claude-cli-llm-client.ts's privateClaudeCwd for the same on the CLI front end.
    let mut cmd = Command::new(&claude_path);
    cmd.args(&args).current_dir(claude_cwd()?).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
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
  /// How long the command ran. The wait for the person's yes in the system dialog is not part of it.
  duration_ms: u64,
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
/// correct because the child was spawned with `process_group(0)` (see execute_shell_command below),
/// which makes it the leader of its own new process group, i.e. its pgid equals its pid; a
/// negative pid to `kill` targets the whole group instead of one process, reaching a
/// backgrounded/unwaited grandchild that plain `child.kill()` would leave running past the
/// timeout. Shells out to the `kill` binary rather than a raw `libc::kill` syscall to avoid
/// adding a new crate dependency for one call.
#[cfg(unix)]
fn kill_process_tree(child: &std::process::Child) {
  let pgid = child.id();
  let _ = Command::new("kill").args(["-KILL", "--"]).arg(format!("-{pgid}")).status();
}

/// Windows has no process-group-signal equivalent to Unix's negative-pid `kill` — `taskkill`'s
/// `/T` walks and kills the whole descendant tree rooted at the given pid, and `/F` forces
/// termination, which is the closest available guarantee that a timed-out command's own child
/// processes don't survive it.
#[cfg(windows)]
fn kill_process_tree(child: &std::process::Child) {
  let _ = Command::new("taskkill").args(["/F", "/T", "/PID", &child.id().to_string()]).status();
}

/// Keeps an action for later approval and returns the only name it can be carried out by (see actions.rs).
#[tauri::command]
async fn stage_action(app_handle: tauri::AppHandle, action: Action) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || app_handle.state::<ActionStore>().stage(action))
    .await
    .map_err(|e| format!("Internal error staging an action: {e}"))?
}

#[tauri::command]
async fn discard_action(app_handle: tauri::AppHandle, id: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || app_handle.state::<ActionStore>().discard(&id))
    .await
    .map_err(|e| format!("Internal error discarding an action: {e}"))
}

/// Carries out a staged action: a write, an undo, or a command (which is the Rust equivalent of aielia's shell-executor.ts,
/// since a webview cannot start processes). The page names the id and nothing else; the user is shown what will happen in a
/// system dialog (see actions::carry_out). On timeout a command's whole process tree is killed (see kill_process_tree).
/// Returns a command's result, and nothing for the others.
#[tauri::command]
async fn execute_action(app_handle: tauri::AppHandle, id: String, timeout_ms: Option<u64>) -> Result<Option<ShellCommandOutcome>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let root = current_workspace_root(&app_handle)?;
    let store = app_handle.state::<ActionStore>();
    let action = store.take(&id)?;
    let timeout = host_settings::clamp_timeout_ms(timeout_ms);
    let result = actions::carry_out(
      &app_handle.state::<HostState>(),
      &root,
      &action,
      actions::Doing {
        confirm: &|title, message, accept| confirm_action(&app_handle, title, message, accept),
        run: &|command, directory| execute_shell_command(command, directory, timeout),
      },
    );
    store.release(&id, result.is_ok());
    result
  })
  .await
  .map_err(|e| format!("Internal error carrying out an action: {e}"))?
}

/// Records whether files may be written without a question each time, asking before it takes effect. Returns what is in force.
#[tauri::command]
async fn set_write_confirmation(app_handle: tauri::AppHandle, skip: bool) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || {
    app_handle.state::<HostState>().set_unconfirmed_writes(skip, || {
      confirm_with_user(
        &app_handle,
        "Write files without asking?",
        "Approval prompts are turned off in Settings. Allow Aielia to write files and undo changes in the workspace without a system confirmation each time? Shell commands, and changes to hidden or start-up files, are still shown for confirmation.".to_string(),
        "Allow",
      )
    })
  })
  .await
  .map_err(|e| format!("Internal error changing the write setting: {e}"))?
}

/// Windows programs write in the console's code page (an OEM one by default), and the output is read as UTF-8. `chcp` changes
/// the hidden console of a first cmd.exe, and a second one, started after it, runs the command (the first keeps writing its
/// own output in the old code page). The command travels in a variable, expanded after the first cmd has read its line, so
/// nothing in it is read twice; with /s the second removes exactly the outer quotes. As in app-node's shell.ts.
#[cfg(any(windows, test))]
fn windows_shell_arguments(system_root: &str) -> String {
  let system = format!("{system_root}\\System32");
  format!("/d /v:on /s /c \"\"{system}\\chcp.com\" 65001>nul & \"{system}\\cmd.exe\" /d /s /c \"!{WINDOWS_COMMAND_VAR}!\"\"")
}

#[cfg(any(windows, test))]
const WINDOWS_COMMAND_VAR: &str = "BAH_COMMAND";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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
  let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
  #[cfg(windows)]
  let mut cmd = {
    use std::os::windows::process::CommandExt;
    // Named by full path: the current folder is the workspace.
    let mut c = Command::new(format!("{system_root}\\System32\\cmd.exe"));
    // cmd.exe does not read the quoting `arg` would add.
    c.raw_arg(windows_shell_arguments(&system_root));
    // A console of its own, not shown: `chcp` needs one to change, and a window would flash up without the flag.
    c.creation_flags(CREATE_NO_WINDOW);
    c
  };

  cmd.current_dir(directory).env_clear();
  // Windows programs fail to start or to open sockets without these; none of them is a secret.
  let windows_vars: &[&str] = if cfg!(windows) { &["SystemRoot", "SystemDrive", "TEMP", "TMP"] } else { &[] };
  for key in SHELL_ALLOWED_ENV_VARS.iter().chain(windows_vars) {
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
  #[cfg(windows)]
  cmd.env(WINDOWS_COMMAND_VAR, command);
  cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());

  let mut child = cmd.spawn().map_err(|e| format!("Couldn't run the command: {e}"))?;
  let stdout = child.stdout.take();
  let stderr = child.stderr.take();
  let stdout = OutputReader::start(stdout);
  let stderr = OutputReader::start(stderr);

  // The command is over when the shell has exited and both pipes are closed: something it started in the background
  // keeps them open, and is held to the same timeout.
  let start = std::time::Instant::now();
  let mut timed_out = false;
  let mut exit_status = None;
  loop {
    if exit_status.is_none() {
      match child.try_wait() {
        Ok(status) => exit_status = status,
        Err(_) => break,
      }
    }
    if exit_status.is_some() && stdout.is_finished() && stderr.is_finished() {
      break;
    }
    if start.elapsed() >= timeout {
      timed_out = true;
      kill_process_tree(&child);
      let _ = child.wait();
      // What left the process group may still hold a pipe; it is not waited for beyond this.
      let killed = std::time::Instant::now();
      while !(stdout.is_finished() && stderr.is_finished()) && killed.elapsed() < std::time::Duration::from_secs(1) {
        std::thread::sleep(std::time::Duration::from_millis(20));
      }
      break;
    }
    std::thread::sleep(std::time::Duration::from_millis(20));
  }

  Ok(ShellCommandOutcome {
    output: truncate_output(format!("{}{}", stdout.text(), stderr.text()), SHELL_MAX_OUTPUT_BYTES),
    exit_code: if timed_out { None } else { exit_status.and_then(|s| s.code()) },
    timed_out,
    duration_ms: start.elapsed().as_millis() as u64,
  })
}

/// Reads one pipe of a command on its own thread. At most twice the output cap is kept; the rest is still drained, so a
/// command that floods output can neither block on a full pipe nor exhaust memory.
struct OutputReader {
  kept: std::sync::Arc<Mutex<Vec<u8>>>,
  thread: std::thread::JoinHandle<()>,
}

impl OutputReader {
  fn start<R: Read + Send + 'static>(source: Option<R>) -> Self {
    let kept = std::sync::Arc::new(Mutex::new(Vec::new()));
    let sink = kept.clone();
    let thread = std::thread::spawn(move || {
      let Some(mut source) = source else { return };
      let mut chunk = [0u8; 8192];
      loop {
        match source.read(&mut chunk) {
          Ok(0) => return,
          Ok(n) => {
            let mut kept = sink.lock().unwrap_or_else(|p| p.into_inner());
            let room = (SHELL_MAX_OUTPUT_BYTES * 2).saturating_sub(kept.len());
            kept.extend_from_slice(&chunk[..n.min(room)]);
          }
          Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
          Err(_) => return,
        }
      }
    });
    Self { kept, thread }
  }

  fn is_finished(&self) -> bool {
    self.thread.is_finished()
  }

  fn text(&self) -> String {
    String::from_utf8_lossy(&self.kept.lock().unwrap_or_else(|p| p.into_inner())).into_owned()
  }
}

// ── Workspace-scoped file I/O (raw std::fs, not @tauri-apps/plugin-fs) ──
//
// aielia's fileTools/shellTools (read_file/list_directory/write_file/
// run_shell_command, and the .pending-actions staging both share) need real read/write
// access to `workspaceRoot` — a path known only at runtime (a directory the user picks via
// Settings, or the fallback from fallback_workspace_root). @tauri-apps/plugin-fs's capability system requires a *static* scope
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
// execute_action already made for their own custom commands. Bug this fixes: before
// this, fileTools/shellTools on desktop used tauri-fs-backend.ts (the $APPLOCALDATA-scoped
// one) directly against workspaceRoot paths, which always failed with a "forbidden path"
// error — invisible as long as claude-cli was the only backend (its file tools run inside
// a Rust-spawned Node subprocess via file-tools-mcp-server.mjs, never touching this JS
// backend at all), but broke the moment desktop could use the anthropic/openai/openrouter
// backends too, since those route file tools through the generic JS-side dispatch.

fn authorize_workspace_path(app_handle: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
  app_handle.state::<HostState>().authorize_path(&current_workspace_root(app_handle)?, path)
}

/// For the page's own writes: only inside the app's record folders. Other changes go through a staged action.
fn authorize_record_path(app_handle: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
  app_handle.state::<HostState>().authorize_record_path(&current_workspace_root(app_handle)?, path)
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
    let target = authorize_record_path(&app_handle, &path)?;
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
    let target = authorize_record_path(&app_handle, &path)?;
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
    let target = authorize_record_path(&app_handle, &path)?;
    std::fs::create_dir_all(&target).map_err(|e| format!("Couldn't create directory \"{path}\": {e}"))
  })
  .await
  .map_err(|e| format!("Internal error creating a workspace directory: {e}"))?
}

/// Every name directly inside a directory (files, folders, links, hidden ones), sorted: what Node's `readdir` answers, so
/// `list_directory` shows the same here as in the terminal app. The path check covers the directory; opening a listed name is
/// checked again.
fn read_dir_names(target: &Path) -> Result<Vec<String>, String> {
  let fail = |e: std::io::Error| format!("Couldn't list \"{}\": {e}", target.display());
  let mut names = Vec::new();
  for entry in std::fs::read_dir(target).map_err(fail)? {
    if let Some(name) = entry.map_err(fail)?.file_name().to_str() {
      names.push(name.to_string());
    }
  }
  names.sort();
  Ok(names)
}

/// FsBackend.readDir.
#[tauri::command]
async fn workspace_read_dir(app_handle: tauri::AppHandle, path: String) -> Result<Vec<String>, String> {
  tauri::async_runtime::spawn_blocking(move || read_dir_names(&authorize_workspace_path(&app_handle, &path)?))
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
/// reader, which has to walk down into subfolders (`workspace_read_dir` does not say which names are folders).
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
    // Mirrors execute_shell_command's own process_group(0) call — the grandchild inherits the same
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

#[cfg(all(test, unix))]
mod shell_command_tests {
  use super::execute_shell_command;
  use std::time::{Duration, Instant};

  #[test]
  fn something_left_running_in_the_background_is_held_to_the_timeout() {
    let started = Instant::now();
    let outcome = execute_shell_command("echo started; sleep 30 &", &std::env::temp_dir(), 1_000).unwrap();
    assert!(started.elapsed() < Duration::from_secs(10), "waited for the background process");
    assert!(outcome.timed_out);
    assert_eq!(outcome.output, "started\n");
  }

  #[test]
  fn a_finished_command_returns_its_output_and_code_and_a_flood_is_capped() {
    let outcome = execute_shell_command("echo out; echo err >&2; exit 3", &std::env::temp_dir(), 5_000).unwrap();
    assert_eq!((outcome.output.as_str(), outcome.exit_code, outcome.timed_out), ("out\nerr\n", Some(3), false));
    let outcome = execute_shell_command("head -c 300000 /dev/zero | tr '\\0' x", &std::env::temp_dir(), 5_000).unwrap();
    assert!(outcome.output.ends_with("(truncated)") && outcome.output.len() < 21_000 && !outcome.timed_out);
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
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(&outside, &link).unwrap();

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
    .plugin(tauri_plugin_window_state::Builder::default().build())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
    .manage(background::Background::default())
    .on_window_event(background::on_window_event)
    .invoke_handler(tauri::generate_handler![
      run_claude_prompt,
      cancel_claude_prompt,
      run_claude_prompt_with_file_tools,
      stage_action,
      execute_action,
      discard_action,
      set_write_confirmation,
      resolve_workspace_root,
      choose_workspace_directory,
      set_shell_enabled,
      check_claude_available,
      get_env_llm_backend,
      print_window,
      routine_files::routines_write_file,
      routine_files::routines_rename_file,
      routine_files::routines_remove_file,
      routine_files::routines_make_dir,
      background::routines_set_active,
      background::routines_notify,
      background::routines_login_item,
      background::routines_set_login_item,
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
      secrets::keychain_set_api_key,
      secrets::keychain_has_api_key,
      secrets::keychain_delete_api_key,
      secrets::keychain_set_secret,
      secrets::keychain_has_secret,
      secrets::keychain_delete_secret,
      http_bridge::http_request,
      http_bridge::http_cancel,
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
      let _ = CLAUDE_CWD.set(host_dir.join("claude-cwd"));
      app.manage(ActionStore::load(host_dir.clone()));
      app.manage(HostState::load(host_dir)?);
      background::start(app.handle())?;
      window_fit::fit_main_window(app.handle());
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running tauri application")
    .run(|_app, _event| {
      // a click on the Dock icon brings back a window that was closed to the tray
      #[cfg(target_os = "macos")]
      if let tauri::RunEvent::Reopen { .. } = _event {
        background::show_main(_app);
      }
    });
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

  #[test]
  fn an_old_claude_without_setting_sources_is_told_to_update() {
    assert_eq!(claude_failure_message("", "error: unknown option '--setting-sources'\n", "exit status: 1"), super::CLAUDE_TOO_OLD);
    assert_eq!(claude_failure_message("", "error: unknown option '--other'", "exit status: 1"), "error: unknown option '--other'");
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

#[cfg(test)]
mod desktop_fault_tests {
  #[test]
  fn a_listing_names_folders_and_hidden_entries_too() {
    let dir = std::env::temp_dir().join(format!("listing-{}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    std::fs::create_dir_all(dir.join("sub")).unwrap();
    std::fs::write(dir.join("b.txt"), "").unwrap();
    std::fs::write(dir.join(".env"), "").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(dir.join("nowhere"), dir.join("link")).unwrap();
    let expected: &[&str] = if cfg!(unix) { &[".env", "b.txt", "link", "sub"] } else { &[".env", "b.txt", "sub"] };
    assert_eq!(super::read_dir_names(&dir).unwrap(), expected);
    assert!(super::read_dir_names(&dir.join("missing")).is_err());
    std::fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn the_windows_shell_asks_for_utf8_and_keeps_the_command_out_of_the_line() {
    assert_eq!(
      super::windows_shell_arguments(r"C:\Windows"),
      r#"/d /v:on /s /c ""C:\Windows\System32\chcp.com" 65001>nul & "C:\Windows\System32\cmd.exe" /d /s /c "!BAH_COMMAND!"""#
    );
  }

  #[cfg(unix)]
  #[test]
  fn a_command_reports_how_long_it_ran() {
    let outcome = super::execute_shell_command("sleep 0.3", &std::env::temp_dir(), 5_000).unwrap();
    assert!((300..5_000).contains(&outcome.duration_ms), "{}", outcome.duration_ms);
  }
}

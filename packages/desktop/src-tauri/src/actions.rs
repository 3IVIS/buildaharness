//! Approval owned by this process: the actions Aielia has staged are kept here, and one is carried out by naming its id, after
//! the user has seen what it does in a system dialog.
//!
//! The list is kept in the settings folder, outside the page's reach, so an approval still works after a restart. The page's
//! own record of a staged action (`.pending-actions/`) is only what it shows; what runs is what is kept here and shown in the
//! dialog. This module depends only on std, serde and the host settings, so it can be tested without a window.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::host_settings::{self, HostState};

const ACTIONS_FILE: &str = "actions.json";
/// Mirrors the page's PENDING_ACTION_MAX_AGE_MS: an older action is abandoned.
const MAX_AGE_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_ACTIONS: usize = 200;
const MAX_ACTION_BYTES: usize = 10_000_000;

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Restore {
  pub path: String,
  pub content: String,
}

/// What can be staged here. A staged record's other fields are ignored. Email is not one: the app's mail is sent by
/// `mail_smtp_send`, which asks for itself.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
  Write { path: String, content: String },
  Shell { command: String, cwd: String },
  Revert { restore: Vec<Restore>, remove: Vec<String> },
}

impl Action {
  fn size(&self) -> usize {
    match self {
      Action::Write { path, content } => path.len() + content.len(),
      Action::Shell { command, cwd } => command.len() + cwd.len(),
      Action::Revert { restore, remove } => restore.iter().map(|r| r.path.len() + r.content.len()).sum::<usize>() + remove.iter().map(String::len).sum::<usize>(),
    }
  }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Staged {
  staged_ms: u64,
  action: Action,
}

#[derive(Default)]
struct Inner {
  staged: HashMap<String, Staged>,
  /// Being carried out now.
  busy: HashSet<String>,
}

pub struct ActionStore {
  dir: PathBuf,
  inner: Mutex<Inner>,
}

fn now_ms() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn new_id() -> Result<String, String> {
  let mut bytes = [0u8; 16];
  getrandom::getrandom(&mut bytes).map_err(|e| format!("Couldn't name the action: {e}"))?;
  Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn safe_id(id: &str) -> bool {
  !id.is_empty() && id.len() <= 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

impl ActionStore {
  pub fn load(dir: PathBuf) -> Self {
    let mut staged: HashMap<String, Staged> =
      std::fs::read(dir.join(ACTIONS_FILE)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    prune(&mut staged);
    Self { dir, inner: Mutex::new(Inner { staged, busy: HashSet::new() }) }
  }

  fn lock(&self) -> MutexGuard<'_, Inner> {
    self.inner.lock().unwrap_or_else(|p| p.into_inner())
  }

  fn save(&self, inner: &Inner) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("Couldn't keep the staged action: {e}");
    std::fs::create_dir_all(&self.dir).map_err(fail)?;
    let temp = self.dir.join(format!("{ACTIONS_FILE}.tmp"));
    let bytes = serde_json::to_vec(&inner.staged).map_err(|e| format!("Couldn't keep the staged action: {e}"))?;
    std::fs::write(&temp, bytes).map_err(fail)?;
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      std::fs::set_permissions(&temp, std::fs::Permissions::from_mode(0o600)).map_err(fail)?;
    }
    std::fs::rename(&temp, self.dir.join(ACTIONS_FILE)).map_err(fail)
  }

  fn insert(&self, id: String, action: Action) -> Result<(), String> {
    if action.size() > MAX_ACTION_BYTES {
      return Err("The action is too large to stage.".into());
    }
    let mut inner = self.lock();
    inner.staged.insert(id, Staged { staged_ms: now_ms(), action });
    prune(&mut inner.staged);
    self.save(&inner)
  }

  /// Keeps `action` and returns the id it is carried out by.
  pub fn stage(&self, action: Action) -> Result<String, String> {
    let id = new_id()?;
    self.insert(id.clone(), action)?;
    Ok(id)
  }

  /// Keeps an action staged under an id someone else chose (the claude-cli tool server). An id already held is not replaced.
  pub fn register(&self, id: &str, action: Action) -> Result<(), String> {
    if !safe_id(id) || self.lock().staged.contains_key(id) {
      return Ok(());
    }
    self.insert(id.to_string(), action)
  }

  /// The action to carry out. It stays kept until `release` says it was done, and cannot be taken twice at once.
  pub fn take(&self, id: &str) -> Result<Action, String> {
    let mut inner = self.lock();
    prune(&mut inner.staged);
    let Some(action) = inner.staged.get(id).map(|s| s.action.clone()) else {
      return Err(format!("unknown_action: no staged action with id \"{id}\""));
    };
    if !inner.busy.insert(id.to_string()) {
      return Err("The action is already being carried out.".into());
    }
    Ok(action)
  }

  /// Ends what `take` began: a carried out action is forgotten, a refused or failed one can be approved again.
  pub fn release(&self, id: &str, done: bool) {
    let mut inner = self.lock();
    inner.busy.remove(id);
    if done {
      inner.staged.remove(id);
      if let Err(e) = self.save(&inner) {
        eprintln!("[actions] {e}");
      }
    }
  }

  pub fn discard(&self, id: &str) {
    self.release(id, true);
  }
}

fn prune(staged: &mut HashMap<String, Staged>) {
  let oldest = now_ms().saturating_sub(MAX_AGE_MS);
  staged.retain(|_, s| s.staged_ms >= oldest);
  while staged.len() > MAX_ACTIONS {
    let Some(id) = staged.iter().min_by_key(|(_, s)| s.staged_ms).map(|(id, _)| id.clone()) else { return };
    staged.remove(&id);
  }
}

/// What carrying an action out needs from the app: the dialog and the command runner.
pub struct Doing<'a, R> {
  /// Shows `message` and returns true only on a yes.
  pub confirm: &'a dyn Fn(&str, &str, &str) -> Result<bool, String>,
  /// Runs an approved command in a folder.
  pub run: &'a dyn Fn(&str, &std::path::Path) -> Result<R, String>,
}

const RUNS_CODE_NOTE: &str = "This changes a hidden or start-up file, which programs may run by themselves. It is always asked about.";

/// How an error begins when the person said no in a system dialog; the page reads it (chat-ui's declined.ts) and shows the
/// rest as it is, not as a failure.
pub const DECLINED: &str = "declined_by_user: ";

fn declined(what: &str) -> String {
  format!("{DECLINED}You declined it in the system dialog, so {what}.")
}

/// Carries `action` out in the workspace `root`. A command is shown every time; a write or an undo is shown unless the user
/// confirmed that files may be written without asking. Returns a command's result.
pub fn carry_out<R>(state: &HostState, root: &str, action: &Action, doing: Doing<'_, R>) -> Result<Option<R>, String> {
  match action {
    Action::Shell { command, cwd } => {
      if !state.shell_enabled() {
        return Err("The command was not run: shell commands are turned off.".to_string());
      }
      let directory = host_settings::resolve_shell_cwd(root, cwd)?;
      let message = host_settings::shell_confirmation_message(command, &directory.to_string_lossy())?;
      if !(doing.confirm)("Run this command?", &message, "Run")? {
        return Err(declined("the command was not run"));
      }
      (doing.run)(command, &directory).map(Some)
    }
    Action::Write { path, content } => {
      let target = state.authorize_action_path(root, path)?;
      let risky = host_settings::runs_code_later(root, &target);
      if risky || !state.writes_unconfirmed() {
        let current = std::fs::read_to_string(&target).ok();
        let existing = if target.exists() { Some(current.map(|c| c.lines().count())) } else { None };
        let mut message = host_settings::write_confirmation_message(root, &target.to_string_lossy(), existing, content);
        if risky {
          message = format!("{RUNS_CODE_NOTE}\n\n{message}");
        }
        if !(doing.confirm)("Write this file?", &message, "Write")? {
          return Err(declined("the file was not written"));
        }
      }
      write_file(&target, content)?;
      Ok(None)
    }
    Action::Revert { restore, remove } => {
      // Every path is checked before the first change.
      let restore = restore.iter().map(|r| Ok((state.authorize_action_path(root, &r.path)?, &r.content))).collect::<Result<Vec<_>, String>>()?;
      let remove = remove.iter().map(|p| state.authorize_action_path(root, p)).collect::<Result<Vec<_>, String>>()?;
      let risky = restore.iter().map(|(p, _)| p).chain(remove.iter()).any(|p| host_settings::runs_code_later(root, p));
      if risky || !state.writes_unconfirmed() {
        let text = |p: &PathBuf| p.to_string_lossy().to_string();
        let restored: Vec<(String, String)> = restore.iter().map(|(p, c)| (text(p), (*c).clone())).collect();
        let mut message = host_settings::revert_confirmation_message(root, &restored, &remove.iter().map(text).collect::<Vec<_>>());
        if risky {
          message = format!("{RUNS_CODE_NOTE}\n\n{message}");
        }
        if !(doing.confirm)("Undo these changes?", &message, "Undo")? {
          return Err(declined("nothing was undone"));
        }
      }
      for (target, content) in restore {
        write_file(&target, content)?;
      }
      for target in remove {
        match std::fs::remove_file(&target) {
          Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Couldn't remove \"{}\": {e}", target.display())),
          _ => {}
        }
      }
      Ok(None)
    }
  }
}

fn write_file(target: &std::path::Path, content: &str) -> Result<(), String> {
  if let Some(parent) = target.parent() {
    std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't create parent directory for \"{}\": {e}", target.display()))?;
  }
  std::fs::write(target, content).map_err(|e| format!("Couldn't write \"{}\": {e}", target.display()))
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::cell::RefCell;
  use std::fs;

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("actions-{name}-{}", std::process::id()));
    fs::remove_dir_all(&dir).ok();
    fs::create_dir_all(dir.join("workspace")).unwrap();
    fs::create_dir_all(dir.join("outside")).unwrap();
    dir
  }

  fn text(path: PathBuf) -> String {
    path.to_str().unwrap().to_string()
  }

  fn write(path: &str, content: &str) -> Action {
    Action::Write { path: path.into(), content: content.into() }
  }

  /// Runs `action`, answering every question with `yes`; returns the outcome and what was asked.
  fn run(state: &HostState, root: &str, action: &Action, yes: bool) -> (Result<Option<String>, String>, Vec<String>) {
    let asked = RefCell::new(Vec::new());
    let result = carry_out(
      state,
      root,
      action,
      Doing {
        confirm: &|title, message, _| {
          asked.borrow_mut().push(format!("{title}\n{message}"));
          Ok(yes)
        },
        run: &|command, directory| Ok(format!("{command} in {}", directory.display())),
      },
    );
    (result, asked.into_inner())
  }

  #[test]
  fn an_action_is_taken_by_id_once_at_a_time_and_survives_a_restart_until_done() {
    let dir = scratch("store");
    let store = ActionStore::load(dir.join("host"));
    let id = store.stage(write("a.txt", "x")).unwrap();
    assert_eq!(id.len(), 32);
    assert!(store.take("nope").unwrap_err().starts_with("unknown_action"));
    assert_eq!(store.take(&id).unwrap(), write("a.txt", "x"));
    assert!(store.take(&id).unwrap_err().contains("already"));
    store.release(&id, false);
    let store = ActionStore::load(dir.join("host"));
    assert!(store.take(&id).is_ok());
    store.release(&id, true);
    assert!(ActionStore::load(dir.join("host")).take(&id).unwrap_err().starts_with("unknown_action"));
    // An id chosen elsewhere is kept, but cannot be used to replace what is held.
    store.register("cli-1", write("a.txt", "first")).unwrap();
    store.register("cli-1", write("a.txt", "second")).unwrap();
    store.register("../x", write("a.txt", "y")).unwrap();
    assert_eq!(store.take("cli-1").unwrap(), write("a.txt", "first"));
    assert!(store.take("../x").is_err());
    store.discard("cli-1");
    assert!(store.take("cli-1").is_err());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn a_staged_record_reads_as_an_action_whatever_else_it_holds() {
    let record = r#"{"id":"w2","stagedAt":"2026-01-01T00:00:01.000Z","formatVersion":2,"kind":"write","path":"a.txt","content":"hi","basis":{},"fingerprint":"f"}"#;
    assert_eq!(serde_json::from_str::<Action>(record).unwrap(), write("a.txt", "hi"));
    assert!(serde_json::from_str::<Action>(r#"{"kind":"email","to":"a@b.c"}"#).is_err());
  }

  #[test]
  fn a_write_happens_only_after_a_yes_that_shows_it() {
    let dir = scratch("write");
    let root = text(dir.join("workspace"));
    let state = HostState::load(dir.join("host")).unwrap();
    let action = write("sub/a.txt", "line one\nline two\n");
    let (result, asked) = run(&state, &root, &action, false);
    assert_eq!(result.unwrap_err(), "declined_by_user: You declined it in the system dialog, so the file was not written.");
    assert!(!dir.join("workspace/sub/a.txt").exists());
    assert!(asked[0].replace('\\', "/").contains("sub/a.txt") && asked[0].contains("(new file)") && asked[0].contains("| line one\n| line two"), "{}", asked[0]);
    let (result, _) = run(&state, &root, &action, true);
    assert_eq!(result, Ok(None));
    assert_eq!(fs::read_to_string(dir.join("workspace/sub/a.txt")).unwrap(), "line one\nline two\n");
    let (_, asked) = run(&state, &root, &write("sub/a.txt", "z"), false);
    assert!(asked[0].contains("replaces the current file of 2 lines"), "{}", asked[0]);
    // Standing approval, itself confirmed once.
    assert!(state.set_unconfirmed_writes(true, || true).unwrap());
    let (result, asked) = run(&state, &root, &write("b.txt", "z"), false);
    assert_eq!(result, Ok(None));
    assert!(asked.is_empty());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn a_hidden_or_hook_file_is_asked_about_even_with_standing_approval() {
    let dir = scratch("hooks");
    let root = text(dir.join("workspace"));
    let state = HostState::load(dir.join("host")).unwrap();
    assert!(state.set_unconfirmed_writes(true, || true).unwrap());
    let actions = [
      write(".git/hooks/pre-commit", "#!/bin/sh"),
      write(".zshrc", "x"),
      Action::Revert { restore: vec![Restore { path: ".claude/settings.json".into(), content: "{}".into() }], remove: vec![] },
    ];
    for action in actions {
      let (result, asked) = run(&state, &root, &action, false);
      assert!(result.unwrap_err().contains("declined"), "{action:?}");
      assert_eq!(asked.len(), 1);
    }
    assert!(!dir.join("workspace/.git").exists() && !dir.join("workspace/.zshrc").exists());
    assert_eq!(run(&state, &root, &write("plain.txt", "x"), false).1.len(), 0);
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn nothing_outside_the_workspace_is_written_or_removed() {
    let dir = scratch("outside");
    let root = text(dir.join("workspace"));
    let state = HostState::load(dir.join("host")).unwrap();
    fs::write(dir.join("outside/keep"), "k").unwrap();
    for path in ["../outside/new".to_string(), text(dir.join("outside/new"))] {
      let (result, asked) = run(&state, &root, &write(&path, "x"), true);
      assert!(result.is_err() && asked.is_empty(), "{path}");
    }
    let revert = Action::Revert { restore: vec![Restore { path: "ok.txt".into(), content: "x".into() }], remove: vec!["../outside/keep".into()] };
    assert!(run(&state, &root, &revert, true).0.is_err());
    // The whole undo is refused: not even the part inside the workspace is applied.
    assert!(!dir.join("workspace/ok.txt").exists() && dir.join("outside/keep").exists());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn an_undo_restores_and_removes_after_one_question() {
    let dir = scratch("revert");
    let root = text(dir.join("workspace"));
    let state = HostState::load(dir.join("host")).unwrap();
    fs::write(dir.join("workspace/new.txt"), "n").unwrap();
    let revert = Action::Revert { restore: vec![Restore { path: "old.txt".into(), content: "o".into() }], remove: vec!["new.txt".into(), "gone.txt".into()] };
    assert!(run(&state, &root, &revert, false).0.is_err());
    assert!(dir.join("workspace/new.txt").exists());
    let (result, asked) = run(&state, &root, &revert, true);
    assert_eq!(result, Ok(None));
    assert_eq!(asked.len(), 1);
    assert!(asked[0].contains("old.txt") && asked[0].contains("new.txt"));
    assert!(dir.join("workspace/old.txt").exists() && !dir.join("workspace/new.txt").exists());
    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn a_command_needs_the_shell_setting_and_a_yes_even_with_standing_approval_for_writes() {
    let dir = scratch("shell");
    let root = text(dir.join("workspace"));
    let state = HostState::load(dir.join("host")).unwrap();
    let command = Action::Shell { command: "ls".into(), cwd: root.clone() };
    assert!(run(&state, &root, &command, true).0.unwrap_err().contains("turned off"));
    state.set_shell_enabled(true, || true).unwrap();
    state.set_unconfirmed_writes(true, || true).unwrap();
    let (result, asked) = run(&state, &root, &command, false);
    assert!(result.unwrap_err().contains("declined"));
    assert_eq!(asked.len(), 1);
    assert!(run(&state, &root, &command, true).0.unwrap().unwrap().starts_with("ls in "));
    fs::remove_dir_all(&dir).ok();
  }
}

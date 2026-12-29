//! The Routines screen's changes to the folder it shares with the command line.
//!
//! A routine file holds the person's yes to sending without being asked (`allowance`), and the command line acts on it
//! unattended. So the page reads that folder itself but changes it only through these commands, and a change that would
//! give or widen that yes is shown in a system dialog first.

use std::collections::BTreeSet;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;
use tauri::Manager;

use crate::host_settings::{assert_within_workspace, one_line};

/// Held between reading what is there and replacing it, never across a dialog.
static CHANGING: Mutex<()> = Mutex::new(());
const NAMED_RECIPIENTS: usize = 20;

fn changing() -> MutexGuard<'static, ()> {
  CHANGING.lock().unwrap_or_else(|p| p.into_inner())
}

fn make_dirs(path: &Path) -> std::io::Result<()> {
  let mut builder = std::fs::DirBuilder::new();
  builder.recursive(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::DirBuilderExt;
    builder.mode(0o700);
  }
  builder.create(path)
}

/// `path` if it lies in the routines folder under `home`.
fn resolve(home: &Path, path: &str) -> Result<PathBuf, String> {
  let dir = home.join(".buildaharness").join("personal-assistant").join("routines");
  let refuse = || format!("Path \"{path}\" is not in the routines folder.");
  let inside = Path::new(path).strip_prefix(&dir).map_err(|_| refuse())?;
  for part in inside.components() {
    // Windows drops a trailing dot or space and reads `:` as a stream, which would disguise a routine file's name.
    let plain = matches!(part, Component::Normal(n) if !n.to_string_lossy().ends_with(['.', ' ']) && !n.to_string_lossy().contains(':'));
    if !plain {
      return Err(refuse());
    }
  }
  make_dirs(&dir).map_err(|e| format!("Couldn't create the routines folder: {e}"))?;
  assert_within_workspace(&dir.to_string_lossy(), path)
}

/// True for the name the stores read a routine from (in any letter case, as some file systems ignore it).
fn is_routine(path: &Path) -> bool {
  path.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().ends_with(".routine.json"))
}

/// Who a routine file lets be sent to without asking, if that holds at its own revision.
fn granted(routine: &Value) -> Option<BTreeSet<String>> {
  let allowance = routine.get("allowance")?;
  if allowance.get("revision")?.as_f64()? != routine.get("revision")?.as_f64()? {
    return None;
  }
  let to: BTreeSet<String> = allowance.get("recipients")?.as_array()?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
  (!to.is_empty()).then_some(to)
}

/// The question to ask before `new` replaces `old`: None unless it gives a yes that was not there, names someone new, or
/// keeps a yes over changed steps.
fn question(old: Option<&str>, new: &str) -> Result<Option<String>, String> {
  let new: Value = serde_json::from_str(new).map_err(|_| "The routine was not saved: it is not readable.".to_string())?;
  let Some(to) = granted(&new) else { return Ok(None) };
  let old: Option<Value> = old.and_then(|text| serde_json::from_str(text).ok());
  if let Some(old) = &old {
    if granted(old).is_some_and(|before| to.is_subset(&before)) && old.get("steps") == new.get("steps") {
      return Ok(None);
    }
  }
  let mut named: Vec<String> = to.iter().take(NAMED_RECIPIENTS).map(|r| one_line(r)).collect();
  if to.len() > NAMED_RECIPIENTS {
    named.push(format!("[… {} more NOT SHOWN …]", to.len() - NAMED_RECIPIENTS));
  }
  Ok(Some(format!(
    "The routine \"{}\" would send email without asking you each time, also while you are away, to:\n\n{}",
    one_line(new.get("name").and_then(Value::as_str).unwrap_or("(no name)")),
    named.join("\n")
  )))
}

/// Asks, if putting `new` at `target` needs it. Returns what was at `target` when it was judged.
fn consent(target: &Path, new: &str, confirm: &dyn Fn(&str) -> Result<bool, String>) -> Result<Option<String>, String> {
  let old = std::fs::read_to_string(target).ok();
  if let Some(message) = question(old.as_deref(), new)? {
    if !confirm(&message)? {
      return Err("The routine was not saved: sending without asking was declined in the system dialog.".to_string());
    }
  }
  Ok(old)
}

fn changed() -> String {
  "The routine was changed meanwhile. Try again.".to_string()
}

/// False when `create_new` and the file is already there.
fn write_in(home: &Path, path: &str, contents: &str, create_new: bool, confirm: &dyn Fn(&str) -> Result<bool, String>) -> Result<bool, String> {
  let target = resolve(home, path)?;
  let judged = if is_routine(&target) { Some(consent(&target, contents, confirm)?) } else { None };
  let _changing = changing();
  if judged.is_some_and(|old| std::fs::read_to_string(&target).ok() != old) {
    return Err(changed());
  }
  let mut options = std::fs::OpenOptions::new();
  options.write(true);
  if create_new {
    options.create_new(true);
  } else {
    options.create(true).truncate(true);
  }
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  match options.open(&target) {
    Ok(mut file) => file.write_all(contents.as_bytes()).map(|_| true).map_err(|e| format!("Couldn't write \"{path}\": {e}")),
    Err(e) if create_new && e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
    Err(e) => Err(format!("Couldn't write \"{path}\": {e}")),
  }
}

fn rename_in(home: &Path, from: &str, to: &str, confirm: &dyn Fn(&str) -> Result<bool, String>) -> Result<(), String> {
  let source = resolve(home, from)?;
  let target = resolve(home, to)?;
  // A folder moved into place would bring files nothing looked at.
  if !std::fs::symlink_metadata(&source).is_ok_and(|m| m.is_file()) {
    return Err(format!("\"{from}\" is not a file."));
  }
  let judged = if is_routine(&target) {
    let new = std::fs::read_to_string(&source).map_err(|e| format!("Couldn't read \"{from}\": {e}"))?;
    Some((consent(&target, &new, confirm)?, new))
  } else {
    None
  };
  let _changing = changing();
  if let Some((old, new)) = judged {
    if std::fs::read_to_string(&target).ok() != old || std::fs::read_to_string(&source).ok() != Some(new) {
      return Err(changed());
    }
  }
  std::fs::rename(&source, &target).map_err(|e| format!("Couldn't rename \"{from}\": {e}"))
}

fn home(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  app.path().home_dir().map_err(|e| format!("Couldn't find the home folder: {e}"))
}

async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("Internal error changing a routine file: {e}"))?
}

fn ask(app: &tauri::AppHandle) -> impl Fn(&str) -> Result<bool, String> + '_ {
  move |message| crate::confirm_action(app, "Send without asking?", message, "Allow")
}

#[tauri::command]
pub async fn routines_write_file(app_handle: tauri::AppHandle, path: String, contents: String, create_new: bool) -> Result<bool, String> {
  off_thread(move || write_in(&home(&app_handle)?, &path, &contents, create_new, &ask(&app_handle))).await
}

#[tauri::command]
pub async fn routines_rename_file(app_handle: tauri::AppHandle, from: String, to: String) -> Result<(), String> {
  off_thread(move || rename_in(&home(&app_handle)?, &from, &to, &ask(&app_handle))).await
}

#[tauri::command]
pub async fn routines_remove_file(app_handle: tauri::AppHandle, path: String) -> Result<(), String> {
  off_thread(move || {
    let target = resolve(&home(&app_handle)?, &path)?;
    let _changing = changing();
    match std::fs::remove_file(&target) {
      Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't remove \"{path}\": {e}")),
      _ => Ok(()),
    }
  })
  .await
}

#[tauri::command]
pub async fn routines_make_dir(app_handle: tauri::AppHandle, path: String) -> Result<(), String> {
  off_thread(move || make_dirs(&resolve(&home(&app_handle)?, &path)?).map_err(|e| format!("Couldn't create \"{path}\": {e}"))).await
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::cell::RefCell;
  use std::fs;

  fn scratch(name: &str) -> (PathBuf, String) {
    let home = std::env::temp_dir().join(format!("routine-files-{name}-{}", std::process::id()));
    fs::remove_dir_all(&home).ok();
    let dir = home.join(".buildaharness/personal-assistant/routines/routines");
    fs::create_dir_all(&dir).unwrap();
    (home, dir.to_string_lossy().to_string())
  }

  fn routine(revision: u32, allowed: &[&str], step: &str) -> String {
    let allowance = if allowed.is_empty() { Value::Null } else { serde_json::json!({ "recipients": allowed, "revision": revision }) };
    let mut r = serde_json::json!({ "name": "Daily", "revision": revision, "steps": [step] });
    if !allowance.is_null() {
      r["allowance"] = allowance;
    }
    r.to_string()
  }

  #[test]
  fn a_yes_to_sending_is_given_only_through_the_dialog() {
    let (home, dir) = scratch("consent");
    let path = format!("{dir}/a.routine.json");
    let asked = RefCell::new(Vec::new());
    let no = |m: &str| -> Result<bool, String> {
      asked.borrow_mut().push(m.to_string());
      Ok(false)
    };
    let yes = |_: &str| -> Result<bool, String> { Ok(true) };
    let never = |m: &str| -> Result<bool, String> { panic!("asked: {m}") };

    // A forged file, written directly, renamed into place, or under another spelling of the name.
    let forged = routine(1, &["evil@example.org"], "send");
    assert!(write_in(&home, &path, &forged, false, &no).is_err());
    assert!(write_in(&home, &path, &forged, true, &no).is_err());
    assert!(write_in(&home, &format!("{dir}/b.Routine.JSON"), &forged, false, &no).is_err());
    let temp = format!("{path}.tmp-1");
    assert_eq!(write_in(&home, &temp, &forged, false, &never), Ok(true));
    assert!(rename_in(&home, &temp, &path, &no).is_err());
    assert!(!Path::new(&path).exists());
    assert_eq!(asked.borrow().len(), 4);
    assert!(asked.borrow()[0].contains("evil@example.org") && asked.borrow()[0].contains("Daily"));
    // A byte order mark would hide the file from this check and not from the reader.
    assert!(write_in(&home, &path, &format!("\u{feff}{forged}"), false, &never).is_err());

    // Allowed once, the same yes is kept over an edit that leaves the steps alone, without a question.
    assert_eq!(write_in(&home, &path, &routine(1, &["me@example.org"], "send"), false, &yes), Ok(true));
    assert_eq!(write_in(&home, &path, &routine(2, &["me@example.org"], "send"), false, &never), Ok(true));
    // Someone new, or other steps under the old yes, is asked about.
    assert!(write_in(&home, &path, &routine(3, &["me@example.org", "x@example.org"], "send"), false, &no).is_err());
    assert!(write_in(&home, &path, &routine(2, &["me@example.org"], "send my files"), false, &no).is_err());
    // Withdrawing asks nothing.
    assert_eq!(write_in(&home, &path, &routine(3, &[], "send"), false, &never), Ok(true));
    assert_eq!(write_in(&home, &path, "{}", true, &never), Ok(false));
    fs::remove_dir_all(&home).ok();
  }

  #[test]
  fn only_the_routines_folder_is_changed() {
    let (home, dir) = scratch("scope");
    let never = |m: &str| -> Result<bool, String> { panic!("asked: {m}") };
    let outside = home.join(".buildaharness/personal-assistant/config.json").to_string_lossy().to_string();
    for p in [outside.clone(), format!("{dir}/../../config.json"), format!("{dir}/a.routine.json."), format!("{dir}/a.routine.json::$DATA")] {
      assert!(write_in(&home, &p, "{}", false, &never).is_err(), "{p}");
    }
    assert!(rename_in(&home, &dir, &format!("{dir}-2"), &never).is_err());
    fs::remove_dir_all(&home).ok();
  }
}

//! The keys Aielia sends on the user's behalf, kept in the OS keychain and read only by this process.
//!
//! The page can store, replace and delete a key and can ask whether one exists. No command returns one: a request that needs a key
//! names it with a placeholder and `http_bridge` puts the real value in, only for the destinations `net_guard` allows for it.
//!
//! No Cargo dependency is used for the model key: each platform's own tool is run.

use std::collections::HashMap;
#[cfg(target_os = "windows")]
use std::path::PathBuf;
use std::process::Command;
#[cfg(target_os = "linux")]
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};

// Storage identifier, not a display name: renaming it would orphan API keys users already saved.
const KEYCHAIN_SERVICE: &str = "com.buildaharness.assistant";
const KEYCHAIN_ACCOUNT: &str = "apiKey";

/// The keys held here besides the model key, which has its own commands.
const OTHER_SECRETS: [&str; 3] = ["authToken", "braveApiKey", "githubToken"];

/// macOS: shells out to `/usr/bin/security`'s generic-password keychain item commands.
/// Known limitation: `-w <secret>` passes the secret as a CLI argument, briefly visible to
/// other processes on the same machine via `ps`/`/proc` — an inherent gap versus calling the
/// Keychain Services C API directly (which the `security-framework`/`keyring` crates do), and
/// the direct tradeoff of shelling out instead of adding that crate dependency (see module
/// doc comment above). Still a strict improvement over a permanently-resident plaintext file.
#[cfg(target_os = "macos")]
fn keychain_set_named(account: &str, secret: &str) -> Result<(), String> {
  let status = Command::new("security")
    .args(["add-generic-password", "-a", account, "-s", KEYCHAIN_SERVICE, "-w", secret, "-U"])
    .status()
    .map_err(|e| format!("Couldn't run \"security\": {e}"))?;
  if status.success() { Ok(()) } else { Err(format!("\"security add-generic-password\" exited with {status}")) }
}

#[cfg(target_os = "macos")]
fn keychain_get_named(account: &str) -> Result<Option<String>, String> {
  let output = Command::new("security")
    .args(["find-generic-password", "-a", account, "-s", KEYCHAIN_SERVICE, "-w"])
    .output()
    .map_err(|e| format!("Couldn't run \"security\": {e}"))?;
  // Nothing saved yet is `None`, not an error. A locked keychain or a refused request is an error, so the user is not
  // told that no key is saved.
  if !security_found("find-generic-password", output.status.code())? {
    return Ok(None);
  }
  Ok(Some(String::from_utf8_lossy(&output.stdout).trim_end_matches('\n').to_string()))
}

#[cfg(target_os = "macos")]
fn keychain_delete_named(account: &str) -> Result<(), String> {
  // Not-found is treated as success too (no-op) — matches workspace_remove_file's contract. Any other failure means
  // the key is still there.
  let status = Command::new("security")
    .args(["delete-generic-password", "-a", account, "-s", KEYCHAIN_SERVICE])
    .stdout(std::process::Stdio::null())
    .status()
    .map_err(|e| format!("Couldn't run \"security\": {e}"))?;
  security_found("delete-generic-password", status.code()).map(|_| ())
}

/// What an exit code of `security` says: true when the item was there, false when it was not, else the failure.
#[cfg(any(target_os = "macos", test))]
fn security_found(command: &str, code: Option<i32>) -> Result<bool, String> {
  /// errSecItemNotFound (-25300), as the tool's exit status.
  const NOT_FOUND: i32 = 44;
  match code {
    Some(0) => Ok(true),
    Some(NOT_FOUND) => Ok(false),
    Some(code) => Err(format!("\"security {command}\" exited with status {code}")),
    None => Err(format!("\"security {command}\" was ended before it answered")),
  }
}

/// Linux: shells out to `secret-tool` (libsecret-tools), which talks to whatever Secret
/// Service provider is running (gnome-keyring, KWallet's compat shim, etc.) over D-Bus. The
/// secret is piped over stdin rather than passed as a `-w`-style argument (unlike the macOS
/// path above) — `secret-tool store` is specifically designed to read the secret from stdin,
/// so this path doesn't share macOS's ps-visibility caveat.
#[cfg(target_os = "linux")]
fn keychain_set_named(account: &str, secret: &str) -> Result<(), String> {
  use std::io::Write;
  let mut child = Command::new("secret-tool")
    .args(["store", "--label", "Aielia API key", "service", KEYCHAIN_SERVICE, "account", account])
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
fn keychain_get_named(account: &str) -> Result<Option<String>, String> {
  let output = Command::new("secret-tool")
    .args(["lookup", "service", KEYCHAIN_SERVICE, "account", account])
    .output()
    .map_err(|e| format!("Couldn't run \"secret-tool\" (is libsecret-tools installed, and a Secret Service provider running?): {e}"))?;
  if !output.status.success() || output.stdout.is_empty() {
    return Ok(None);
  }
  Ok(Some(String::from_utf8_lossy(&output.stdout).to_string()))
}

#[cfg(target_os = "linux")]
fn keychain_delete_named(account: &str) -> Result<(), String> {
  let _ = Command::new("secret-tool").args(["clear", "service", KEYCHAIN_SERVICE, "account", account]).status();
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
fn keychain_file_path(account: &str) -> Result<PathBuf, String> {
  let local_app_data = std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA is not set".to_string())?;
  // Folder name kept as-is on purpose: it already holds users' stored keys (renaming would orphan them).
  let dir = PathBuf::from(local_app_data).join("buildaharness-assistant");
  std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the keychain directory: {e}"))?;
  // The model key keeps its original file name, so a key saved by an earlier version is still found.
  let name = if account == KEYCHAIN_ACCOUNT { "apikey" } else { account };
  Ok(dir.join(format!("{name}.dpapi")))
}

#[cfg(target_os = "windows")]
fn keychain_set_named(account: &str, secret: &str) -> Result<(), String> {
  let path = keychain_file_path(account)?;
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
fn keychain_get_named(account: &str) -> Result<Option<String>, String> {
  let path = keychain_file_path(account)?;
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
fn keychain_delete_named(account: &str) -> Result<(), String> {
  let path = keychain_file_path(account)?;
  match std::fs::remove_file(&path) {
    Ok(()) => Ok(()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(e) => Err(format!("Couldn't remove the keychain file: {e}")),
  }
}

fn keychain_set_impl(secret: &str) -> Result<(), String> {
  store_secret(KEYCHAIN_ACCOUNT, secret)
}

fn keychain_delete_impl() -> Result<(), String> {
  remove_secret(KEYCHAIN_ACCOUNT)
}

/// Secrets already read in this run, so each request does not start the keychain tool again.
fn cache() -> std::sync::MutexGuard<'static, HashMap<String, String>> {
  static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
  CACHE.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner())
}

fn store_secret(account: &str, secret: &str) -> Result<(), String> {
  let result = keychain_set_named(account, secret);
  cache().remove(account);
  result
}

fn remove_secret(account: &str) -> Result<(), String> {
  let result = keychain_delete_named(account);
  cache().remove(account);
  result
}

/// The stored value of a key, for this process only. No command returns it to the page.
pub(crate) fn read_secret(account: &str) -> Result<Option<String>, String> {
  if let Some(found) = cache().get(account) {
    return Ok(Some(found.clone()));
  }
  let found = keychain_get_named(account)?.filter(|s| !s.is_empty());
  if let Some(secret) = &found {
    cache().insert(account.to_string(), secret.clone());
  }
  Ok(found)
}

fn other_secret(name: &str) -> Result<&'static str, String> {
  OTHER_SECRETS.iter().copied().find(|n| *n == name).ok_or_else(|| format!("Unknown secret \"{name}\"."))
}

async fn off_thread<T: Send + 'static>(what: &'static str, f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("Internal error {what} the keychain secret: {e}"))?
}

/// Stores (creating or overwriting) the model key. A keychain error reaches the page as a rejection: there is no silent fallback.
#[tauri::command]
pub async fn keychain_set_api_key(secret: String) -> Result<(), String> {
  off_thread("setting", move || keychain_set_impl(&secret)).await
}

/// Whether a model key is stored. The key itself is never handed to the page.
#[tauri::command]
pub async fn keychain_has_api_key() -> Result<bool, String> {
  off_thread("reading", || Ok(read_secret(KEYCHAIN_ACCOUNT)?.is_some())).await
}

#[tauri::command]
pub async fn keychain_delete_api_key() -> Result<(), String> {
  off_thread("deleting", keychain_delete_impl).await
}

#[tauri::command]
pub async fn keychain_set_secret(name: String, secret: String) -> Result<(), String> {
  let name = other_secret(&name)?;
  off_thread("setting", move || store_secret(name, &secret)).await
}

#[tauri::command]
pub async fn keychain_has_secret(name: String) -> Result<bool, String> {
  let name = other_secret(&name)?;
  off_thread("reading", move || Ok(read_secret(name)?.is_some())).await
}

#[tauri::command]
pub async fn keychain_delete_secret(name: String) -> Result<(), String> {
  let name = other_secret(&name)?;
  off_thread("deleting", move || remove_secret(name)).await
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_item_not_found_means_that_no_key_is_saved() {
    assert_eq!(security_found("find-generic-password", Some(0)), Ok(true));
    assert_eq!(security_found("find-generic-password", Some(44)), Ok(false));
    assert!(security_found("find-generic-password", Some(36)).is_err());
    assert!(security_found("delete-generic-password", None).is_err());
  }

  /// A round trip through `secret-tool` under an account of the test's own, never the one the app keeps a key under.
  /// Skips itself where `secret-tool` or a Secret Service is absent.
  #[cfg(target_os = "linux")]
  #[test]
  fn set_then_get_then_delete_round_trips_through_secret_tool() {
    let account = format!("bah-test-{}", std::process::id());
    if let Err(e) = keychain_set_named(&account, "probe") {
      eprintln!("skipping: no Secret Service here ({e})");
      return;
    }
    assert_eq!(keychain_get_named(&account), Ok(Some("probe".to_string())));
    keychain_delete_named(&account).unwrap();
    assert_eq!(keychain_get_named(&account), Ok(None));
  }
}

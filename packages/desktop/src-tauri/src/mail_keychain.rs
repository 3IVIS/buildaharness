//! Account-keyed keychain for mail credentials (Email, phase R2).
//!
//! One API over Keychain Services (macOS), Credential Manager (Windows) and the Secret Service (Linux), through the
//! `keyring` crate. Commands take an account id: set, get, delete. The model-key commands in `lib.rs` are unchanged.
//!
//! When there is no usable keyring (typically Linux without a Secret Service), every command fails with an error
//! string that starts with `no_keyring:`. The TypeScript side then keeps the token for the session only and shows a
//! notice. There is no plain-file fallback, by decision (2026-11-13).

use keyring::Error as KeyringError;
use std::sync::{Mutex, MutexGuard};

/// Storage identifier, not a display name. Kept apart from the model-key service so the two never collide. The page's own
/// entries are here.
const MAIL_SERVICE: &str = "com.buildaharness.assistant.mail";
/// The entries Rust owns (OAuth tokens, app passwords). No page command names this service, whatever account id it passes.
/// It must not end like `MAIL_SERVICE`: Windows finds a credential by `{account}.{service}` alone, ignoring case.
const HOST_SERVICE: &str = "com.buildaharness.assistant.mail-host";
/// Prefix the page recognises as "no keyring on this machine".
pub const NO_KEYRING_PREFIX: &str = "no_keyring:";

/// Prefix for "the person closed or refused the keychain box": the store works, so it must not read as missing.
pub const CANCELLED_PREFIX: &str = "keychain_cancelled:";

/// macOS errSecUserCanceled (-128), read from the library's debug form: the number is the same in every language.
fn cancelled(e: &dyn std::error::Error) -> bool {
  format!("{e:?}").contains("code: -128,")
}

fn map_err(e: KeyringError) -> String {
  match e {
    KeyringError::NoStorageAccess(ref inner) | KeyringError::PlatformFailure(ref inner) if cancelled(inner.as_ref()) => {
      format!("{CANCELLED_PREFIX} the keychain request was cancelled")
    }
    // No secret-service daemon, no D-Bus, a locked or missing store: the page falls back to the session.
    KeyringError::NoStorageAccess(inner) => format!("{NO_KEYRING_PREFIX} {inner}"),
    KeyringError::PlatformFailure(inner) => format!("{NO_KEYRING_PREFIX} {inner}"),
    other => format!("keychain error: {other}"),
  }
}

fn valid_account(account_id: &str) -> Result<(), String> {
  if account_id.is_empty() || account_id.len() > 200 {
    return Err("keychain error: invalid account id".to_string());
  }
  Ok(())
}

fn entry_in(service: &str, account_id: &str) -> Result<keyring::Entry, String> {
  valid_account(account_id)?;
  keyring::Entry::new(service, account_id).map_err(map_err)
}

/// The page's own entries.
pub fn secret_set_impl(account_id: &str, value: &str) -> Result<(), String> {
  OsStore.set(MAIL_SERVICE, account_id, value)
}

/// Not found is `Ok(None)`, matching the model-key `get` and the TypeScript `SecretStore` contract.
pub fn secret_get_impl(account_id: &str) -> Result<Option<String>, String> {
  OsStore.get(MAIL_SERVICE, account_id)
}

/// Deleting a missing entry succeeds (idempotent), like the model-key `delete`.
pub fn secret_delete_impl(account_id: &str) -> Result<(), String> {
  OsStore.delete(MAIL_SERVICE, account_id)
}

/// A keychain as this module needs it, so the move of old entries can be tested without the real one.
trait Store {
  fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
  fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String>;
  fn delete(&self, service: &str, account: &str) -> Result<(), String>;
}

struct OsStore;

impl Store for OsStore {
  fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
    match entry_in(service, account)?.get_password() {
      Ok(v) => Ok(Some(v)),
      Err(KeyringError::NoEntry) => Ok(None),
      Err(e) => Err(map_err(e)),
    }
  }
  fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
    entry_in(service, account)?.set_password(value).map_err(map_err)
  }
  fn delete(&self, service: &str, account: &str) -> Result<(), String> {
    match entry_in(service, account)?.delete_credential() {
      Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
      Err(e) => Err(map_err(e)),
    }
  }
}

// Earlier versions (desktop 0.1.16) kept Rust's entries under the page's service, and read only there. For one release
// those entries stay, so that going back to such a version keeps its sign-ins; the page is refused their ids
// (`page_guard`). TODO the release after 0.1.17: move instead of copy, and stop writing the old place.
//
// The one rule: where both places hold a value, the old one is never older. It is written first, and only an earlier
// version writes it alone (a new sign-in after going back), so a differing old value is the one to use.

fn host_get_in(store: &dyn Store, account: &str) -> Result<Option<String>, String> {
  let found = store.get(HOST_SERVICE, account)?;
  let old = match store.get(MAIL_SERVICE, account) {
    Ok(old) => old,
    // The sign-in is known: a refused look at the old place must not lose it.
    Err(_) if found.is_some() => None,
    Err(e) => return Err(e),
  };
  let Some(old) = old else { return Ok(found) };
  if found.as_deref() != Some(old.as_str()) {
    if let Err(e) = store.set(HOST_SERVICE, account, &old) {
      log::warn!("a keychain entry could not be copied: {e}");
    }
  }
  Ok(Some(old))
}

fn host_set_in(store: &dyn Store, account: &str, value: &str) -> Result<(), String> {
  // Only an account that has an old entry needs it kept up to date (or one where that cannot be told).
  if !matches!(store.get(MAIL_SERVICE, account), Ok(None)) {
    if let Err(e) = store.set(MAIL_SERVICE, account, value) {
      log::warn!("an old keychain entry could not be updated: {e}");
      // Left stale it would win over the new value, so it goes; if it cannot, nothing is changed.
      store.delete(MAIL_SERVICE, account)?;
    }
  }
  store.set(HOST_SERVICE, account, value)
}

/// Both places, the old one first: if it is refused nothing has been removed and the error says so, rather than the
/// sign-in seeming gone and then coming back from the old entry.
fn host_delete_in(store: &dyn Store, account: &str) -> Result<(), String> {
  store.delete(MAIL_SERVICE, account)?;
  store.delete(HOST_SERVICE, account)
}

/// One of these at a time, so that a read copying an old value cannot overwrite one written meanwhile.
static HOST_LOCK: Mutex<()> = Mutex::new(());

fn host_lock() -> MutexGuard<'static, ()> {
  HOST_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn host_get(account_id: &str) -> Result<Option<String>, String> {
  let _one = host_lock();
  host_get_in(&OsStore, account_id)
}
pub fn host_set(account_id: &str, value: &str) -> Result<(), String> {
  let _one = host_lock();
  host_set_in(&OsStore, account_id, value)
}
pub fn host_delete(account_id: &str) -> Result<(), String> {
  let _one = host_lock();
  host_delete_in(&OsStore, account_id)
}

/// The page-facing commands refuse the ids of the entries Rust owns, in any spelling: an entry not yet moved is still
/// under the page's service, and Windows ignores letter case when it looks a credential up.
fn page_guard(account_id: &str) -> Result<(), String> {
  // Upper case, not lower: letters such as the long s count as their plain form.
  let folded = account_id.to_uppercase();
  let reserved = [crate::mail_net::RESERVED_PREFIX, crate::mail_imap::PASSWORD_PREFIX].iter().any(|p| folded.starts_with(&p.to_uppercase()));
  if reserved || account_id.chars().any(char::is_control) {
    return Err("keychain error: reserved account id".to_string());
  }
  Ok(())
}

pub fn secret_get_impl_for_page(account_id: &str) -> Result<Option<String>, String> {
  page_guard(account_id)?;
  secret_get_impl(account_id)
}
pub fn secret_set_impl_for_page(account_id: &str, value: &str) -> Result<(), String> {
  page_guard(account_id)?;
  secret_set_impl(account_id, value)
}
pub fn secret_delete_impl_for_page(account_id: &str) -> Result<(), String> {
  page_guard(account_id)?;
  secret_delete_impl(account_id)
}

#[tauri::command]
pub async fn mail_secret_set(account_id: String, value: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || secret_set_impl_for_page(&account_id, &value))
    .await
    .map_err(|e| format!("keychain error: {e}"))?
}

#[tauri::command]
pub async fn mail_secret_get(account_id: String) -> Result<Option<String>, String> {
  tauri::async_runtime::spawn_blocking(move || secret_get_impl_for_page(&account_id))
    .await
    .map_err(|e| format!("keychain error: {e}"))?
}

#[tauri::command]
pub async fn mail_secret_delete(account_id: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || secret_delete_impl_for_page(&account_id))
    .await
    .map_err(|e| format!("keychain error: {e}"))?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn rejects_empty_and_oversized_account_ids() {
    assert!(secret_get_impl("").is_err());
    assert!(secret_set_impl(&"a".repeat(201), "x").is_err());
  }

  #[test]
  fn no_storage_maps_to_the_no_keyring_prefix() {
    let e = map_err(KeyringError::NoStorageAccess("no daemon".into()));
    assert!(e.starts_with(NO_KEYRING_PREFIX));
    let e = map_err(KeyringError::NoEntry);
    assert!(!e.starts_with(NO_KEYRING_PREFIX));
  }

  #[derive(Debug)]
  struct Error {
    #[allow(dead_code)]
    code: i32,
    #[allow(dead_code)]
    message: &'static str,
  }
  impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
      f.write_str(self.message)
    }
  }
  impl std::error::Error for Error {}

  #[test]
  fn a_cancelled_request_is_not_reported_as_a_missing_keyring() {
    let e = map_err(KeyringError::PlatformFailure(Box::new(Error { code: -128, message: "User canceled the operation." })));
    assert!(e.starts_with(CANCELLED_PREFIX), "{e}");
    let other = map_err(KeyringError::PlatformFailure(Box::new(Error { code: -1280, message: "something else" })));
    assert!(other.starts_with(NO_KEYRING_PREFIX), "{other}");
  }

  /// A store that looks entries up as Windows Credential Manager does: `{account}.{service}`, letter case ignored.
  #[derive(Default)]
  struct Windows {
    entries: std::cell::RefCell<std::collections::HashMap<String, String>>,
    read_only: std::cell::Cell<bool>,
    /// A service whose entries the person refuses to have changed or removed.
    refused: std::cell::Cell<Option<&'static str>>,
  }
  fn target(service: &str, account: &str) -> String {
    format!("{account}.{service}").to_uppercase()
  }
  impl Store for Windows {
    fn get(&self, s: &str, a: &str) -> Result<Option<String>, String> {
      Ok(self.entries.borrow().get(&target(s, a)).cloned())
    }
    fn set(&self, s: &str, a: &str, v: &str) -> Result<(), String> {
      if self.read_only.get() || self.refused.get() == Some(s) {
        return Err("keychain error: cannot write".into());
      }
      self.entries.borrow_mut().insert(target(s, a), v.into());
      Ok(())
    }
    fn delete(&self, s: &str, a: &str) -> Result<(), String> {
      if self.refused.get() == Some(s) {
        return Err("keychain_cancelled: the keychain request was cancelled".into());
      }
      self.entries.borrow_mut().remove(&target(s, a));
      Ok(())
    }
  }

  #[test]
  fn the_page_is_refused_reserved_ids_in_any_spelling() {
    for id in ["rust-imap:a", "RUST-IMAP:a", "Rust-Imap:a", "rust-oauth:a", "RUST-OAUTH:a", "ru\u{17f}t-imap:a", "rust-\u{131}map:a", "rust-imap:a\0"] {
      assert!(page_guard(id).is_err(), "{id:?}");
    }
    assert!(page_guard("google:me@example.org").is_ok());
  }

  #[test]
  fn what_rust_keeps_cannot_be_read_under_the_pages_service_by_any_id() {
    let store = Windows::default();
    host_set_in(&store, "rust-imap:acct", "password").unwrap();
    for id in ["rust-imap:acct", "RUST-IMAP:ACCT", "rust-imap:acct.com.buildaharness.assistant.mail-host"] {
      assert_eq!(store.get(MAIL_SERVICE, id).unwrap(), None, "{id}");
    }
    assert_eq!(host_get_in(&store, "rust-imap:acct").unwrap().as_deref(), Some("password"));
  }

  fn both(store: &Windows, account: &str) -> (Option<String>, Option<String>) {
    (store.get(MAIL_SERVICE, account).unwrap(), store.get(HOST_SERVICE, account).unwrap())
  }
  fn pair(value: &str) -> (Option<String>, Option<String>) {
    (Some(value.into()), Some(value.into()))
  }

  #[test]
  fn a_sign_in_kept_by_an_earlier_version_is_copied_and_the_old_entry_stays() {
    let store = Windows::default();
    store.set(MAIL_SERVICE, "rust-oauth:a", "tokens").unwrap();
    // It cannot be written in the new place: it is still answered.
    store.read_only.set(true);
    assert_eq!(host_get_in(&store, "rust-oauth:a").unwrap().as_deref(), Some("tokens"));
    assert_eq!(both(&store, "rust-oauth:a"), (Some("tokens".into()), None));
    store.read_only.set(false);
    assert_eq!(host_get_in(&store, "rust-oauth:a").unwrap().as_deref(), Some("tokens"));
    assert_eq!(both(&store, "rust-oauth:a"), pair("tokens"));
    // A refreshed value reaches the earlier version too.
    host_set_in(&store, "rust-oauth:a", "newer").unwrap();
    assert_eq!(both(&store, "rust-oauth:a"), pair("newer"));
    assert!(page_guard("rust-oauth:a").is_err(), "the page is still refused the old entry");
  }

  #[test]
  fn a_sign_in_made_after_going_back_is_the_one_used() {
    let store = Windows::default();
    host_set_in(&store, "rust-imap:a", "first").unwrap();
    assert_eq!(both(&store, "rust-imap:a"), (None, Some("first".into())), "no old entry is made for a new account");
    store.set(MAIL_SERVICE, "rust-imap:a", "from the earlier version").unwrap();
    assert_eq!(host_get_in(&store, "rust-imap:a").unwrap().as_deref(), Some("from the earlier version"));
    assert_eq!(both(&store, "rust-imap:a"), pair("from the earlier version"));
  }

  #[test]
  fn an_old_entry_that_cannot_be_updated_does_not_come_back() {
    let store = Windows::default();
    store.set(MAIL_SERVICE, "rust-imap:a", "old").unwrap();
    store.refused.set(Some(MAIL_SERVICE));
    assert!(host_set_in(&store, "rust-imap:a", "new").is_err());
    assert_eq!(store.get(HOST_SERVICE, "rust-imap:a").unwrap(), None, "nothing changed");
  }

  #[test]
  fn signing_out_removes_both_and_a_refused_sign_out_removes_neither() {
    let store = Windows::default();
    store.set(MAIL_SERVICE, "rust-oauth:a", "tokens").unwrap();
    host_get_in(&store, "rust-oauth:a").unwrap();
    store.refused.set(Some(MAIL_SERVICE));
    assert!(host_delete_in(&store, "rust-oauth:a").is_err());
    assert_eq!(both(&store, "rust-oauth:a"), pair("tokens"));
    store.refused.set(None);
    host_delete_in(&store, "rust-oauth:a").unwrap();
    assert_eq!(both(&store, "rust-oauth:a"), (None, None));
    assert_eq!(host_get_in(&store, "rust-oauth:a").unwrap(), None);
  }

  /// Real round trip through the OS store. Skips itself when the machine has no keyring (headless CI, Linux without a
  /// Secret Service), which is the very case the typed error exists for.
  #[test]
  fn round_trips_by_account_id_and_is_idempotent_on_delete() {
    let a = format!("test-acct-a-{}", std::process::id());
    let b = format!("test-acct-b-{}", std::process::id());
    match secret_set_impl(&a, "tok-a") {
      Err(e) if e.starts_with(NO_KEYRING_PREFIX) => {
        eprintln!("skipping: no keyring here ({e})");
        return;
      }
      other => other.unwrap(),
    }
    secret_set_impl(&b, "tok-b").unwrap();
    assert_eq!(secret_get_impl(&a).unwrap().as_deref(), Some("tok-a"));
    assert_eq!(secret_get_impl(&b).unwrap().as_deref(), Some("tok-b"));
    secret_set_impl(&a, "tok-a2").unwrap();
    assert_eq!(secret_get_impl(&a).unwrap().as_deref(), Some("tok-a2"));
    secret_delete_impl(&a).unwrap();
    secret_delete_impl(&a).unwrap();
    assert_eq!(secret_get_impl(&a).unwrap(), None);
    assert_eq!(secret_get_impl(&b).unwrap().as_deref(), Some("tok-b"));
    secret_delete_impl(&b).unwrap();
  }
}

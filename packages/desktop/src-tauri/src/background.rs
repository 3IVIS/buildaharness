//! Keeping routines on time (Routines, phase D2). The routines themselves run in the webview; this side only wakes it,
//! keeps the app in the tray while a routine is on, shows system notifications and holds the start-at-login setting.
//! The timer is here because a hidden webview's own timers are slowed or stopped.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Emitter, Manager, State, Window, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

const TICK_EVERY: Duration = Duration::from_secs(30);
const TICK_EVENT: &str = "routines://tick";
const MAIN: &str = "main";

#[derive(Default)]
pub struct Background {
  /// True while at least one routine is on; the webview says so.
  active: AtomicBool,
}

impl Background {
  /// Closing the main window hides it instead of ending the app only then.
  fn keeps_running(&self, window: &str) -> bool {
    window == MAIN && self.active.load(Ordering::SeqCst)
  }
}

pub fn show_main(app: &AppHandle) {
  if let Some(window) = app.get_webview_window(MAIN) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
  }
}

/// Builds the tray icon, hidden until a routine is on, and starts the timer.
pub fn start(app: &AppHandle) -> tauri::Result<()> {
  let icon = build_tray(app)?;
  icon.set_visible(false)?;
  app.manage(icon);
  let handle = app.clone();
  std::thread::spawn(move || loop {
    // the webview reads the routines itself, so one turned on by the command line is noticed too
    let _ = handle.emit_to(MAIN, TICK_EVENT, ());
    std::thread::sleep(TICK_EVERY);
  });
  Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
  let open = MenuItem::with_id(app, "open", "Open Aielia", true, None::<&str>)?;
  let quit = MenuItem::with_id(app, "quit", "Quit (routines stop)", true, None::<&str>)?;
  let menu = Menu::with_items(app, &[&open, &quit])?;
  let mut builder = TrayIconBuilder::new()
    .menu(&menu)
    .tooltip("Aielia is running your routines")
    .on_menu_event(|app, event| match event.id.as_ref() {
      "open" => show_main(app),
      "quit" => app.exit(0),
      _ => {}
    });
  if let Some(image) = app.default_window_icon() {
    builder = builder.icon(image.clone());
  }
  builder.build(app)
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
  if let WindowEvent::CloseRequested { api, .. } = event {
    if window.state::<Background>().keeps_running(window.label()) {
      api.prevent_close();
      let _ = window.hide();
    }
  }
}

#[tauri::command]
pub fn routines_set_active(app: AppHandle, state: State<'_, Background>, active: bool) -> Result<(), String> {
  state.active.store(active, Ordering::SeqCst);
  if let Some(tray) = app.try_state::<TrayIcon>() {
    tray.set_visible(active).map_err(|e| format!("Couldn't change the tray icon: {e}"))?;
  }
  // without the tray there would be no way back to a hidden window
  if !active {
    if let Some(window) = app.get_webview_window(MAIN) {
      if !window.is_visible().unwrap_or(true) {
        show_main(&app);
      }
    }
  }
  Ok(())
}

#[tauri::command]
pub fn routines_notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
  app
    .notification()
    .builder()
    .title(clip(&title, 100))
    .body(clip(&body, 300))
    .show()
    .map_err(|e| format!("Couldn't show a notification: {e}"))
}

fn clip(text: &str, chars: usize) -> String {
  text.chars().take(chars).collect()
}

#[tauri::command]
pub fn routines_login_item(app: AppHandle) -> Result<bool, String> {
  app.autolaunch().is_enabled().map_err(|e| format!("Couldn't read the start-at-login setting: {e}"))
}

/// Off unless a person turns it on.
#[tauri::command]
pub fn routines_set_login_item(app: AppHandle, enabled: bool) -> Result<(), String> {
  let launcher = app.autolaunch();
  let done = if enabled { launcher.enable() } else { launcher.disable() };
  done.map_err(|e| format!("Couldn't change the start-at-login setting: {e}"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn keeps_running_only_for_the_main_window_with_a_routine_on() {
    let background = Background::default();
    assert!(!background.keeps_running(MAIN));
    background.active.store(true, Ordering::SeqCst);
    assert!(background.keeps_running(MAIN));
    assert!(!background.keeps_running("other"));
  }

  #[test]
  fn clips_by_character() {
    assert_eq!(clip("héllo", 2), "hé");
  }
}

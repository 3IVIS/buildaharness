//! The window opens no larger than the screen it is on. The configured size (and one remembered from a bigger screen) can
//! exceed a small or scaled display, which leaves the edges and the bottom row out of reach.

use tauri::{Manager, PhysicalPosition, PhysicalSize};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
  pub x: i32,
  pub y: i32,
  pub width: u32,
  pub height: u32,
}

/// Where a window of `outer` (its frame included) goes when it does not lie inside `area`: shrunk to it where it is too
/// big, moved in where it hangs over an edge. `None` when it already fits.
fn fit(outer: Rect, area: Rect) -> Option<Rect> {
  let side = |pos: i32, len: u32, start: i32, room: u32| {
    let len = len.min(room);
    (pos.clamp(start, start + (room - len) as i32), len)
  };
  let (x, width) = side(outer.x, outer.width, area.x, area.width);
  let (y, height) = side(outer.y, outer.height, area.y, area.height);
  let fitted = Rect { x, y, width, height };
  (fitted != outer).then_some(fitted)
}

/// Fits the main window into the work area (the screen without the taskbar, Dock and menu bar) of its monitor. A maximized
/// or full-screen window already is.
pub fn fit_main_window(app: &tauri::AppHandle) {
  let Some(window) = app.get_webview_window("main") else { return };
  if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
    return;
  }
  let Some(monitor) = window.current_monitor().ok().flatten().or_else(|| window.primary_monitor().ok().flatten()) else { return };
  let (Ok(position), Ok(outer), Ok(inner)) = (window.outer_position(), window.outer_size(), window.inner_size()) else { return };
  let work = monitor.work_area();
  let area = Rect { x: work.position.x, y: work.position.y, width: work.size.width, height: work.size.height };
  let now = Rect { x: position.x, y: position.y, width: outer.width, height: outer.height };
  let Some(fitted) = fit(now, area) else { return };
  // The size set is that of the content: the frame around it is taken off.
  let frame = (outer.width.saturating_sub(inner.width), outer.height.saturating_sub(inner.height));
  let size = PhysicalSize::new(fitted.width.saturating_sub(frame.0), fitted.height.saturating_sub(frame.1));
  if let Err(e) = window.set_size(size).and_then(|()| window.set_position(PhysicalPosition::new(fitted.x, fitted.y))) {
    log::warn!("Couldn't fit the window to the screen: {e}");
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  const fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
    Rect { x, y, width, height }
  }

  #[test]
  fn a_window_larger_than_the_screen_is_shrunk_into_it() {
    let area = rect(0, 0, 1024, 720);
    assert_eq!(fit(rect(-38, 20, 1116, 799), area), Some(rect(0, 0, 1024, 720)));
    // Narrow enough, too tall: only the height changes, and it moves up.
    assert_eq!(fit(rect(100, 50, 600, 799), area), Some(rect(100, 0, 600, 720)));
  }

  #[test]
  fn a_window_over_an_edge_is_moved_in_and_one_that_fits_is_left_alone() {
    let area = rect(1920, 25, 1440, 875);
    assert_eq!(fit(rect(3000, 500, 1100, 760), area), Some(rect(2260, 140, 1100, 760)));
    assert_eq!(fit(rect(2000, 60, 1100, 760), area), None);
  }
}

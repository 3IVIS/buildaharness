import { invoke } from '@tauri-apps/api/core'

/**
 * The desktop settings the Rust side owns (src-tauri/src/host_settings.rs): the workspace folder, whether shell
 * commands are allowed and whether files may be written without a system confirmation. The page asks; a change takes effect only after a choice the user makes in a system dialog.
 */

export interface WorkspaceInfo {
  root: string
  /** False when `root` is the fallback folder rather than one the user chose. */
  chosen: boolean
}

/**
 * The workspace folder in force. `requested` is the one in the page's settings: it applies if it was just picked with
 * chooseWorkspaceDirectory, or, for settings saved by an earlier version, after one confirmation.
 */
export function resolveWorkspaceRoot(requested: string | undefined): Promise<WorkspaceInfo> {
  return invoke<WorkspaceInfo>('resolve_workspace_root', { requested: requested ?? null })
}

/** The folder picker for the Settings screen. Null when cancelled. The pick applies once the settings are saved. */
export function chooseWorkspaceDirectory(): Promise<string | null> {
  return invoke<string | null>('choose_workspace_directory')
}

/**
 * Tells the host whether the settings have approval prompts off. It asks the user once before it writes files or undoes changes
 * without a system dialog. Returns whether it now does.
 */
export function syncWriteApprovalOff(off: boolean): Promise<boolean> {
  return invoke<boolean>('set_write_confirmation', { skip: off })
}

/** Tells the host whether the settings have shell commands on. Returns what it allows: false if the user said no. */
export function syncShellEnabled(enabled: boolean): Promise<boolean> {
  return invoke<boolean>('set_shell_enabled', { enabled })
}

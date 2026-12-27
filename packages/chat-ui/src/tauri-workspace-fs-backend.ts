import { invoke } from '@tauri-apps/api/core'
import type { FsBackend } from '@buildaharness/runtime'

/**
 * Workspace-root-scoped FsBackend for the desktop build's file/shell tools (read_file/
 * list_directory/write_file/run_shell_command, and the `.pending-actions` staging both
 * share) — backed by new Rust commands (src-tauri/src/lib.rs's workspace_* family) that do
 * raw std::fs I/O with their own path-containment check, not @tauri-apps/plugin-fs. Writing, removing and mkdir work only in
 * the app's record folders (`.pending-actions`, `.undo-log`, `.buildaharness`): a file in the workspace is changed through an
 * approved action (tauri-action-host.ts). The workspace folder is held by
 * the Rust side (see tauri-host-settings.ts), so no call here names it.
 *
 * tauri-fs-backend.ts (createTauriFsBackend) stays correctly scoped to $APPLOCALDATA via a
 * static capability grant, for transcripts/config/experience — that scope can never cover
 * `workspaceRoot` too, since it's a runtime-chosen path (the fallback folder, or a directory a
 * user picks later via Settings) with no way to declare it in advance. Using
 * createTauriFsBackend() for fileTools/shellTools against a workspaceRoot path used to fail
 * with a "forbidden path" error on every write_file/run_shell_command call — invisible as
 * long as claude-cli was the desktop build's only backend (its file tools run inside a
 * Rust-spawned Node subprocess via file-tools-mcp-server.mjs, never touching this JS
 * backend), but live the moment desktop could use the anthropic/openai/openrouter backends
 * too, which route file tools through PersonalAssistant's own generic JS-side dispatch.
 */
/** The workspace backend plus a read-only listing that marks each entry as a file or a folder (Write's repository reader walks down with it). */
export type TauriWorkspaceFsBackend = FsBackend & { listDir(path: string): Promise<{ name: string; directory: boolean }[]> }

/**
 * With no argument: the workspace. With `pickedFolder` (a folder from the `pick_workspace_directory` dialog): a
 * read-only backend over that folder, which the host allows for folders picked since the app started.
 */
export function createTauriWorkspaceFsBackend(pickedFolder?: string): TauriWorkspaceFsBackend {
  if (pickedFolder !== undefined) return pickedFolderBackend(pickedFolder)
  return {
    async listDir(path) {
      return await invoke<{ name: string; directory: boolean }[]>('workspace_list_dir', { path })
    },
    async readTextFile(path) {
      const contents = await invoke<string | null>('workspace_read_text_file', { path })
      return contents ?? undefined
    },
    async writeTextFile(path, contents) {
      await invoke('workspace_write_text_file', { path, contents })
    },
    async removeFile(path) {
      await invoke('workspace_remove_file', { path })
    },
    async mkdir(path) {
      await invoke('workspace_mkdir', { path })
    },
    async readDir(path) {
      return await invoke<string[]>('workspace_read_dir', { path })
    },
    async realpath(path) {
      return await invoke<string>('workspace_realpath', { path })
    },
  }
}

function pickedFolderBackend(folder: string): TauriWorkspaceFsBackend {
  const readOnly = async (): Promise<never> => {
    throw new Error('A picked folder can only be read.')
  }
  const listDir = (path: string) => invoke<{ name: string; directory: boolean }[]>('picked_folder_list_dir', { folder, path })
  return {
    listDir,
    async readTextFile(path) {
      return (await invoke<string | null>('picked_folder_read_text_file', { folder, path })) ?? undefined
    },
    async readDir(path) {
      return (await listDir(path)).filter((e) => !e.directory).map((e) => e.name)
    },
    writeTextFile: readOnly,
    removeFile: readOnly,
    mkdir: readOnly,
  }
}

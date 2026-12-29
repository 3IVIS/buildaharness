import { invoke } from '@tauri-apps/api/core'
import { exists, readDir, readTextFile } from '@tauri-apps/plugin-fs'
import type { LockFiles } from '@buildaharness/runtime'

/**
 * The files of the desktop app's Routines screen: the folder the command line uses. The page may read it
 * (src-tauri/capabilities/routines.json); every change goes through the host (src-tauri/src/routine_files.rs), which writes
 * the files for this user only and asks in a system dialog before a routine may send without asking.
 * `createTextFile` and `rename` are what the lock and the whole-file writes need.
 */
export function createTauriRoutineFiles(): LockFiles {
  const write = (path: string, contents: string, createNew: boolean): Promise<boolean> =>
    invoke<boolean>('routines_write_file', { path, contents, createNew })
  return {
    async readTextFile(path) {
      if (!(await exists(path))) return undefined
      return await readTextFile(path)
    },
    async writeTextFile(path, contents) {
      await write(path, contents, false)
    },
    createTextFile: (path, contents) => write(path, contents, true),
    async rename(from, to) {
      await invoke('routines_rename_file', { from, to })
    },
    async removeFile(path) {
      await invoke('routines_remove_file', { path })
    },
    async mkdir(path) {
      if (!(await exists(path))) await invoke('routines_make_dir', { path })
    },
    async readDir(path) {
      if (!(await exists(path))) return []
      return (await readDir(path)).filter((e) => e.isFile).map((e) => e.name)
    },
  }
}

import { exists, mkdir, readDir, readTextFile, remove, rename, writeTextFile } from '@tauri-apps/plugin-fs'
import type { LockFiles } from '@buildaharness/runtime'

// only this user may read them, as the command line writes them
const FILE_MODE = 0o600
const DIR_MODE = 0o700

/**
 * The files of the desktop app's Routines screen: the folder the command line uses (src-tauri/capabilities/routines.json is the
 * only access). `createTextFile` and `rename` are what the lock and the whole-file writes need.
 */
export function createTauriRoutineFiles(): LockFiles {
  return {
    async readTextFile(path) {
      if (!(await exists(path))) return undefined
      return await readTextFile(path)
    },
    async writeTextFile(path, contents) {
      await writeTextFile(path, contents, { mode: FILE_MODE })
    },
    async createTextFile(path, contents) {
      try {
        await writeTextFile(path, contents, { createNew: true, mode: FILE_MODE })
        return true
      } catch (error) {
        if (await exists(path)) return false
        throw error
      }
    },
    async rename(from, to) {
      await rename(from, to)
    },
    async removeFile(path) {
      if (await exists(path)) await remove(path)
    },
    async mkdir(path) {
      if (!(await exists(path))) await mkdir(path, { recursive: true, mode: DIR_MODE })
    },
    async readDir(path) {
      if (!(await exists(path))) return []
      return (await readDir(path)).filter((e) => e.isFile).map((e) => e.name)
    },
  }
}

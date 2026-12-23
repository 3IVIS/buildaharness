// The files of the routines on one computer: `<dir>` holds the routines, their run records, the locks, the stored flow runs, what
// the runner remembers and the saved notes. The command line and the desktop app both build theirs here, so they read and
// write the same files and only one of them runs a routine at a time. No node:* and no DOM imports: the files come in as a port.
import { FileSystemAdapter } from '@buildaharness/runtime'
import type { LockFiles, MemoryAdapter } from '@buildaharness/runtime'
import { createFileRoutineStore, type FileRoutineStore } from './store.js'

export type RoutineFiles = FileRoutineStore & {
  /** The stored flow runs. */
  flows: MemoryAdapter
  /** What the runner remembers. */
  state: MemoryAdapter
  /** Writes `<dir>/notes/<id>.md`, over an earlier one with the same id, and gives its path. */
  saveNote(note: { id: string; title: string; text: string }): Promise<string>
}

export function createRoutineFiles(options: Parameters<typeof createFileRoutineStore>[0]): RoutineFiles {
  const { files, dir } = options
  const kept = (namespace: string) => new FileSystemAdapter({ backend: files as LockFiles, baseDir: dir, namespace })
  return {
    ...createFileRoutineStore(options),
    flows: kept('flows'),
    state: kept('state'),
    async saveNote({ id, title, text }) {
      await files.mkdir(`${dir}/notes`)
      const path = `${dir}/notes/${id.replace(/[^\w.-]+/g, '_')}.md`
      await files.writeTextFile(path, `# ${title}\n\n${text}\n`)
      return path
    },
  }
}

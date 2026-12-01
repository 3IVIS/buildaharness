// What the app takes from the platform: files, where its own data lives, a clock. The only file that knows about Node.
import { FileSystemAdapter, type DocumentFolder, type FsBackend, type ILLMClient, type MemoryAdapter, type SettingsStore } from '@buildaharness/runtime'
import { appPaths, nodeFsBackend } from '@buildaharness/app-node'
import type { Config } from './settings.js'
import { IDENTITY } from './identity.js'

export interface Platform {
  /** Needs `stat` and `rename`; `realpath` is how links are seen. */
  fs: FsBackend
  /** Where the app keeps its own records, apart from the folder it works on. */
  dataDir: string
  configFile: string
  /** A model client of your own (tests); the configured backend is used when absent. */
  client?: ILLMClient
}

export function nodePlatform(home?: string): Platform {
  const { dataDir, configFile } = appPaths(IDENTITY, home)
  return { fs: nodeFsBackend(), dataDir, configFile }
}

/** The design's folder port "docs". */
export const DOCS = {
  extensions: ['.txt', '.md', '.markdown'],
  maxFileBytes: 100_000,
  maxChars: 12_000,
  maxFiles: 500,
  maxDepth: 4,
  /** The destination of a move is skipped, so a moved document is not judged again. */
  skipFolders: ['needs-action', 'node_modules', '.git', '.pending-actions', '.undo-log', '.changes'],
}

/** Where a move puts a document: `needs-action/<its own path>`. */
export const DESTINATION = 'needs-action'

export function documentFolder(fs: FsBackend, root: string): DocumentFolder {
  return { fs, root, ...DOCS }
}

/** The app's records, one JSON file per key under the data folder. */
export function dataAdapter(platform: Pick<Platform, 'fs' | 'dataDir'>): MemoryAdapter {
  return new FileSystemAdapter({ backend: platform.fs, baseDir: platform.dataDir, namespace: 'data' })
}

/** Small saved values (the spending total) over the same files: the library has only an in-memory settings store. */
export function fileSettingsStore(adapter: MemoryAdapter): SettingsStore {
  return {
    getSetting: (key) => adapter.get(`setting:${key}`),
    setSetting: (key, value) => adapter.set(`setting:${key}`, value, 'overwrite'),
  }
}

export const folderOf = (config: Config): string => {
  if (!config.folder) throw new Error('No folder is set')
  return config.folder.replace(/\/+$/, '') || '/'
}

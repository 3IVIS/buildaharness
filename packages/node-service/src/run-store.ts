// The harness runs the service holds: one JSON file per run (atomic write, as store.ts does) under `dir`, with a small
// cache in front. Runs survive a restart because every change is written before the reply is sent. The newest `maxRuns`
// are kept; a run created as `checkpointed` is never removed to make room (the rule of the Python code).
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { deserializeCanvasRun, serializeCanvasRun, type CanvasRun, type ExperienceStore, type SerializedCanvasRun } from '@buildaharness/harness'
import { jsonFiles, readJson, writeJson } from './store'

interface RunFile {
  run: SerializedCanvasRun
  checkpointed: boolean
  created_at: string
}

export interface RunStoreOptions {
  dir: string
  /** The store every run with `experience_store: 'shared'` has attached. */
  sharedStore?: ExperienceStore
  /** Runs kept (newest first) besides the checkpointed ones. Default 1000. */
  maxRuns?: number
  /** Runs held in memory between calls. 0 reloads from the file on every call. Default 64. */
  cacheRuns?: number
}

export function runStore({ dir, sharedStore, maxRuns = 1000, cacheRuns = 64 }: RunStoreOptions) {
  const cache = new Map<string, CanvasRun>()
  const path = (id: string) => join(dir, `${createHash('sha256').update(id).digest('hex')}.json`)

  const remember = (run: CanvasRun): void => {
    if (cacheRuns <= 0) return
    cache.delete(run.runId)
    cache.set(run.runId, run)
    while (cache.size > cacheRuns) cache.delete(cache.keys().next().value as string)
  }

  async function prune(): Promise<void> {
    const names = await jsonFiles(dir)
    if (names.length <= maxRuns) return
    const entries = await Promise.all(
      names.map(async (name) => {
        const file = join(dir, name)
        const [info, content] = await Promise.all([stat(file), readFile(file, 'utf8').catch(() => '')])
        let checkpointed = false
        try {
          checkpointed = (JSON.parse(content) as RunFile).checkpointed === true
        } catch {
          /* an unreadable file counts as not checkpointed */
        }
        return { file, time: info.mtimeMs, checkpointed }
      }),
    )
    const removable = entries.filter((e) => !e.checkpointed).sort((a, b) => a.time - b.time)
    for (const entry of removable.slice(0, Math.max(0, entries.length - maxRuns))) await rm(entry.file, { force: true })
    // the cache may hold a run whose file was just removed
    for (const id of [...cache.keys()]) if (!(await stat(path(id)).then(() => true, () => false))) cache.delete(id)
  }

  return {
    async get(id: string): Promise<CanvasRun | undefined> {
      const cached = cache.get(id)
      if (cached) {
        // keep it the newest in the cache
        cache.delete(id)
        cache.set(id, cached)
        return cached
      }
      const file = await readJson<RunFile>(path(id))
      if (!file) return undefined
      const run = deserializeCanvasRun(file.run, { sharedStore })
      remember(run)
      return run
    },
    async isCheckpointed(id: string): Promise<boolean> {
      return (await readJson<RunFile>(path(id)))?.checkpointed === true
    },
    /** Writes the run (the file is the truth; the cache is a copy of it). */
    async save(run: CanvasRun, checkpointed?: boolean): Promise<void> {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const existing = await readJson<RunFile>(path(run.runId))
      await writeJson(path(run.runId), {
        run: serializeCanvasRun(run, { sharedStore }),
        checkpointed: checkpointed ?? existing?.checkpointed ?? false,
        created_at: existing?.created_at ?? new Date().toISOString(),
      } satisfies RunFile)
      remember(run)
      if (!existing) await prune()
    },
    /** Forgets the copy in memory: the next `get` reads the last saved state (how a failed call is undone). */
    discard(id: string): void {
      cache.delete(id)
    },
    async delete(id: string): Promise<boolean> {
      cache.delete(id)
      const had = (await readJson<RunFile>(path(id))) !== undefined
      await rm(path(id), { force: true })
      return had
    },
    async count(): Promise<number> {
      return (await jsonFiles(dir)).length
    },
  }
}

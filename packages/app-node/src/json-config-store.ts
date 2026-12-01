import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { dirname } from 'node:path'
import type { ConfigStore } from '@buildaharness/runtime'

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT'
}

/**
 * JSON-file-backed ConfigStore at a single `config.json` path (typically `appPaths(identity).configFile`).
 *
 * save() merges the patch onto whatever's already persisted (never a blind overwrite of
 * unrelated keys) and writes through a temp-file-then-rename so a crash mid-write can never
 * leave a half-written config.json behind. Setting a key to `undefined` in a
 * patch removes it from the persisted file (JSON.stringify drops undefined-valued
 * properties), which is what a settings reset relies on. A corrupt file warns and reads as empty.
 *
 * Concurrent save() calls on the same instance are serialized through an internal queue —
 * a command line may not wait for one command to finish before dispatching
 * the next (e.g. piped stdin with two settings lines back to back), so without this a
 * second save()'s load-modify-write could race the first's: reading stale state before the
 * first's write lands and silently clobbering it, or (with a timestamp-only temp filename)
 * colliding on the exact same temp path within the same millisecond.
 */
export function jsonConfigStore<C extends object>(path: string, opts: { warn?(message: string): void } = {}): ConfigStore<C> {
  const warn = opts.warn ?? ((message: string) => console.error(message))
  let queue: Promise<unknown> = Promise.resolve()

  const load = async (): Promise<Partial<C>> => {
    let raw: string
    try {
      raw = await readFile(path, 'utf-8')
    } catch (err) {
      if (isEnoent(err)) return {}
      throw err
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      // `null`, a number or an array parses fine but is not a config object; treat it like corrupt JSON.
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
      return parsed as Partial<C>
    } catch {
      warn(`Warning: ${path} is not valid JSON — ignoring it and falling back to defaults.`)
      return {}
    }
  }

  const writePatch = async (patch: Partial<C>): Promise<void> => {
    const existing = await load()
    const merged = { ...existing, ...patch }
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const tempPath = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    // The file may hold API keys and passwords in plain text: owner-only, never world-readable (the temp file is
    // new on every save, so the mode always applies and the rename carries it over the old, possibly 0644, file).
    await writeFile(tempPath, JSON.stringify(merged, null, 2), { encoding: 'utf-8', mode: 0o600 })
    await rename(tempPath, path)
  }

  return {
    load,
    save(patch) {
      const task = queue.then(() => writePatch(patch))
      // A failed save must not poison the queue for saves queued after it.
      queue = task.catch(() => {})
      return task
    },
  }
}

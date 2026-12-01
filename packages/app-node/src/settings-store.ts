import { readFile } from 'node:fs/promises'
import type { SettingsStore } from '@buildaharness/runtime'
import { writeFileAtomic } from './atomic-write.js'

/**
 * A SettingsStore kept in one JSON file (owner-only, written through a temp file and a rename), for values that must survive a
 * restart: a spending total, a running-job marker, an activity log. Values are what JSON keeps, so a Date comes back as text.
 *
 * Writes of one store object are applied one after the other, so two at once do not lose each other. A second process writing
 * the same file is not coordinated with. A missing file reads as empty; a file that is not a JSON object warns and reads as
 * empty, and the next write replaces it. Writing `undefined` removes the key.
 */
export function fileSettingsStore(path: string, opts: { warn?(message: string): void } = {}): SettingsStore {
  const warn = opts.warn ?? ((message: string) => console.error(message))
  let queue: Promise<unknown> = Promise.resolve()

  async function load(): Promise<Record<string, unknown>> {
    let raw: string
    try {
      raw = await readFile(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return {}
      throw error
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
      return parsed as Record<string, unknown>
    } catch {
      warn(`Warning: ${path} is not valid JSON, so its saved values are ignored.`)
      return {}
    }
  }

  return {
    async getSetting(key) {
      await queue.catch(() => {})
      const values = await load()
      return Object.hasOwn(values, key) ? values[key] : undefined
    },
    setSetting(key, value) {
      const task = queue.then(async () => {
        const values = await load()
        if (value === undefined) delete values[key]
        else values[key] = value
        await writeFileAtomic(path, JSON.stringify(values, null, 2))
      })
      queue = task.catch(() => {})
      return task
    },
  }
}

/**
 * Reminders in one file the tool server and its parent both read and write: `{ key: 'reminders', value: [...] }`, the entry shape
 * of the runtime's file memory adapter, so either side reads what the other wrote. Creating is serialized (two calls reading the
 * same list would lose one), and the write is the host's atomic one (temporary file then rename, owner-only permissions).
 */
export interface ReminderFileRecord {
  id: string
  rawText: string
  createdAt: string
  dueAt: string | null
  done: boolean
}

export interface ReminderFilePorts {
  /** Undefined when the file does not exist. */
  readTextFile(path: string): Promise<string | undefined>
  /** Writes the whole file so a crash cannot leave a truncated one: the host's temporary file, mode and rename. */
  writeFileAtomic(path: string, contents: string): Promise<void>
  newId?(): string
  now?(): string
}

export const REMINDERS_FILE_KEY = 'reminders'

export type ReminderFile = ReturnType<typeof createReminderFile>

export function createReminderFile(ports: ReminderFilePorts) {
  let chain: Promise<unknown> = Promise.resolve()

  async function read(file: string): Promise<ReminderFileRecord[]> {
    const raw = await ports.readTextFile(file)
    if (raw === undefined) return []
    const entry = JSON.parse(raw) as { value?: unknown }
    return Array.isArray(entry.value) ? (entry.value as ReminderFileRecord[]) : []
  }

  return {
    read,
    create(file: string, rawText: string, dueAt: string | null = null): Promise<ReminderFileRecord> {
      const run = chain.then(async () => {
        const reminders = await read(file)
        const record: ReminderFileRecord = {
          id: (ports.newId ?? (() => crypto.randomUUID()))(),
          rawText,
          createdAt: (ports.now ?? (() => new Date().toISOString()))(),
          dueAt,
          done: false,
        }
        await ports.writeFileAtomic(file, JSON.stringify({ key: REMINDERS_FILE_KEY, value: [...reminders, record] }))
        return record
      })
      chain = run.then(() => undefined, () => undefined)
      return run
    },
  }
}

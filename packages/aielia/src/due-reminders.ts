// The terminal app's due reminders: printed once when they fall due (or at the next start), then marked done.
import { localDateTime, type ReminderStore } from '@buildaharness/runtime'

const CHECK_MS = 30_000

/** Prints what is due now and keeps looking while the terminal is open. Returns the stop function. */
export function watchDueReminders(store: ReminderStore, say: (text: string) => void, now: () => Date = () => new Date()): () => void {
  const check = async (): Promise<void> => {
    for (const r of await store.listDue(now().toISOString())) {
      say(`\nReminder: ${r.rawText} (due ${localDateTime(new Date(r.dueAt!)).replace('T', ' ')})\n`)
      await store.markDone?.(r.id)
    }
  }
  // A store that cannot be read must not take the session down.
  const run = (): void => void check().catch((error: unknown) => console.error('[could not read the reminders]', error))
  run()
  const timer = setInterval(run, CHECK_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}

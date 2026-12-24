import { useCallback, useEffect, useRef, useState } from 'react'
import { localDateTime } from '@buildaharness/aielia'
import type { ReminderRecord, ReminderStore } from '@buildaharness/runtime'

/** How often an open page looks for reminders that have become due. */
const CHECK_MS = 20_000

const when = (iso: string): string => localDateTime(new Date(iso)).replace('T', ' ')

/** A system notification where the browser already allows one; the bar in the page is shown either way. */
function notify(text: string): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Aielia reminder', { body: text })
  } catch { /* the page's own bar stands */ }
}

/**
 * The bar above the chat: reminders that are due (until marked done), and one just set, with Undo. `refresh` is called after a turn, which may
 * have set one.
 */
export function useReminders(store: () => ReminderStore | undefined): { bar: React.JSX.Element | null; refresh: () => Promise<void> } {
  const [due, setDue] = useState<ReminderRecord[]>([])
  const [added, setAdded] = useState<ReminderRecord[]>([])
  const known = useRef<Set<string> | undefined>(undefined)
  const notified = useRef(new Set<string>())
  const storeRef = useRef(store)
  storeRef.current = store

  const refresh = useCallback(async (): Promise<void> => {
    const current = storeRef.current()
    if (!current) return
    try {
      const all = await current.list()
      const fresh = known.current ? all.filter((r) => !known.current!.has(r.id) && r.dueAt && !r.done) : []
      known.current = new Set(all.map((r) => r.id))
      // One that is gone (a regenerated or edited reply takes its reminders with it) leaves the bar.
      setAdded((prev) => (prev.every((r) => known.current!.has(r.id)) ? prev : prev.filter((r) => known.current!.has(r.id))))
      if (fresh.length > 0) {
        setAdded(fresh)
        // Asked only once there is something to notify about; a browser that wants a click for this says no, and the bar is enough.
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()?.catch(() => undefined)
      }
      const now = await current.listDue(new Date().toISOString())
      setDue(now)
      for (const r of now) {
        if (notified.current.has(r.id)) continue
        notified.current.add(r.id)
        notify(r.rawText)
      }
    } catch (error) {
      console.error('[could not read the reminders]', error)
    }
  }, [])

  useEffect(() => {
    // The first look (once the assistant has its store) records what already exists, so only new ones are announced as set.
    const first = setTimeout(() => void refresh(), 500)
    const timer = setInterval(() => void refresh(), CHECK_MS)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [refresh])

  const done = async (id: string): Promise<void> => {
    await storeRef.current()?.markDone?.(id)
    await refresh()
  }
  const undo = async (id: string): Promise<void> => {
    await storeRef.current()?.remove?.(id)
    setAdded((prev) => prev.filter((r) => r.id !== id))
    await refresh()
  }

  const set = added.filter((r) => !due.some((d) => d.id === r.id))
  const bar = due.length + set.length === 0 ? null : (
    <div className="app__reminders" role="status">
      {due.map((r) => (
        <div key={r.id} className="app__reminder is-due">
          <span>Reminder: {r.rawText} <small>({when(r.dueAt!)})</small></span>
          <button type="button" className="write__link" onClick={() => void done(r.id)}>Done</button>
        </div>
      ))}
      {set.map((r) => (
        <div key={r.id} className="app__reminder">
          <span>Reminder set for {when(r.dueAt!)}: {r.rawText}</span>
          <button type="button" className="write__link" onClick={() => void undo(r.id)}>Undo</button>
          <button type="button" className="write__link" onClick={() => setAdded((prev) => prev.filter((x) => x.id !== r.id))}>OK</button>
        </div>
      ))}
    </div>
  )
  return { bar, refresh }
}

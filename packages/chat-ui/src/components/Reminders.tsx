import { useCallback, useEffect, useRef, useState } from 'react'
import { localDateTime, REMINDER_REPEATS, type ReminderRepeat } from '@buildaharness/aielia'
import { RowMenu } from '../shared-ui/RowMenu'
import { t } from '../messages/reminders'
import type { ReminderRecord, ReminderStore } from '@buildaharness/runtime'

/** How often an open page looks for reminders that have become due. */
const CHECK_MS = 20_000

const when = (iso: string): string => localDateTime(new Date(iso)).replace('T', ' ')

/** A system notification where the browser already allows one; the bar in the page is shown either way. */
function notify(text: string): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(t('notificationTitle'), { body: text })
  } catch { /* the page's own bar stands */ }
}

/** Makes a reminder repeat as a routine; the result is what the bar then says, with whether the one-off reminder is done with. */
export type MakeRoutine = (reminder: ReminderRecord, repeat: ReminderRepeat) => Promise<{ said: string; replaced: boolean; open?: () => void }>

/**
 * The bar above the chat: reminders that are due (until marked done), and one just set, with Undo. `refresh` is called after a turn, which may
 * have set one.
 */
export function useReminders(store: () => ReminderStore | undefined, makeRoutine?: MakeRoutine, hasRoutine?: (reminderId: string) => Promise<boolean>, askToNotify = true): { bar: React.JSX.Element | null; refresh: () => Promise<void> } {
  const [due, setDue] = useState<ReminderRecord[]>([])
  const [added, setAdded] = useState<ReminderRecord[]>([])
  const [made, setMade] = useState<{ said: string; open?: () => void } | undefined>(undefined)
  // Reminders already saved as a routine: "Repeat…" is not offered for them again.
  const [repeated, setRepeated] = useState<ReadonlySet<string>>(new Set())
  const hasRoutineRef = useRef(hasRoutine)
  hasRoutineRef.current = hasRoutine
  const known = useRef<Set<string> | undefined>(undefined)
  const notified = useRef(new Set<string>())
  const storeRef = useRef(store)
  storeRef.current = store
  const askRef = useRef(askToNotify)
  askRef.current = askToNotify

  const refresh = useCallback(async (): Promise<void> => {
    const current = storeRef.current()
    if (!current) return
    try {
      const all = await current.list()
      const check = hasRoutineRef.current
      if (check) {
        const made = await Promise.all(all.filter((r) => !r.done).map(async (r) => ((await check(r.id).catch(() => false)) ? r.id : undefined)))
        setRepeated(new Set(made.filter((id): id is string => id !== undefined)))
      }
      const fresh = known.current ? all.filter((r) => !known.current!.has(r.id) && r.dueAt && !r.done) : []
      known.current = new Set(all.map((r) => r.id))
      // One that is gone (a regenerated or edited reply takes its reminders with it) leaves the bar.
      const open = new Set(all.filter((r) => !r.done).map((r) => r.id))
      // One that was marked done leaves it too: without this, a due reminder marked done comes back as one just set.
      setAdded((prev) => (prev.every((r) => open.has(r.id)) ? prev : prev.filter((r) => open.has(r.id))))
      if (fresh.length > 0) {
        setAdded(fresh)
        // Asked only once there is something to notify about; a browser that wants a click for this says no, and the bar is enough.
        if (askRef.current && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()?.catch(() => undefined)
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

  // A change the store refuses (full or blocked storage) is said in the bar: the reminder is still there.
  const change = async (work: () => Promise<unknown> | undefined): Promise<boolean> => {
    try {
      await work()
      return true
    } catch (error) {
      console.error('[could not change the reminder]', error)
      setMade({ said: t('notChanged') })
      return false
    }
  }
  const done = async (id: string): Promise<void> => {
    if (await change(() => storeRef.current()?.markDone?.(id))) await refresh()
  }
  const undo = async (id: string): Promise<void> => {
    if (!(await change(() => storeRef.current()?.remove?.(id)))) return
    setAdded((prev) => prev.filter((r) => r.id !== id))
    await refresh()
  }

  const repeatReminder = async (reminder: ReminderRecord, repeat: ReminderRepeat): Promise<void> => {
    try {
      const result = await makeRoutine!(reminder, repeat)
      setMade(result)
      setRepeated((prev) => new Set(prev).add(reminder.id))
      if (result.replaced) await undo(reminder.id)
    } catch (error) {
      console.error('[could not make the routine]', error)
      setMade({ said: t('routineNotMade') })
    }
  }
  const repeatBox = (r: ReminderRecord): React.JSX.Element | null => (makeRoutine && r.dueAt && !repeated.has(r.id) ? (
    // A menu, not a list to choose from: an arrow key on a closed list picks, and picking makes the routine.
    <RowMenu className="app__repeat" label={t('makeRoutine')} title={t('makeRoutineTitle')} summary={t('repeat')}>
      {REMINDER_REPEATS.map((o) => <button key={o.value} type="button" onClick={() => void repeatReminder(r, o.value)}>{o.label}</button>)}
    </RowMenu>
  ) : null)

  const set = added.filter((r) => !due.some((d) => d.id === r.id))
  const bar = due.length + set.length === 0 && !made ? null : (
    <div className="app__reminders" role="status">
      {due.map((r) => (
        <div key={r.id} className="app__reminder is-due">
          <span>{t('due', { text: r.rawText })} <small>({when(r.dueAt!)})</small></span>
          <button type="button" className="write__link" onClick={() => void done(r.id)}>{t('done')}</button>
          {repeatBox(r)}
        </div>
      ))}
      {set.map((r) => (
        <div key={r.id} className="app__reminder">
          <span>{t('setFor', { when: when(r.dueAt!), text: r.rawText })}</span>
          <button type="button" className="write__link" onClick={() => void undo(r.id)}>{t('undo')}</button>
          {repeatBox(r)}
          <button type="button" className="write__link" onClick={() => setAdded((prev) => prev.filter((x) => x.id !== r.id))}>{t('ok')}</button>
        </div>
      ))}
      {made && (
        <div className="app__reminder">
          <span>{made.said}</span>
          {made.open && <button type="button" className="write__link" onClick={made.open}>{t('openRoutines')}</button>}
          <button type="button" className="write__link" onClick={() => setMade(undefined)}>{t('ok')}</button>
        </div>
      )}
    </div>
  )
  return { bar, refresh }
}

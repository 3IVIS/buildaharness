import { useEffect, useRef, useState } from 'react'
import type { Folder, Message } from '@buildaharness/aielia'
import { readMailSnoozes, snoozeChoices, type MailAction, type MailSnooze, type MailboxAbilities, type MailboxActions, type MailboxVerb } from '@buildaharness/runtime/mail'
import { MailIcon } from './mail-ui'
import { objectId, useKept } from './kept'

const messages = (n: number): string => `${n} message${n === 1 ? '' : 's'}`

/** What was done, in the words of the bar that offers Undo. */
function doneText(verb: MailboxVerb, n: number, folders: readonly Folder[]): string {
  switch (verb.type) {
    case 'archive': return `Archived ${messages(n)}.`
    case 'trash': return `Moved ${messages(n)} to Trash.`
    case 'junk': return `Moved ${messages(n)} to Junk.`
    case 'move': return `Moved ${messages(n)} to ${folders.find((f) => f.id === verb.folderId)?.name ?? 'the folder'}.`
    case 'read': return `Marked ${messages(n)} as ${verb.read ? 'read' : 'unread'}.`
    case 'snooze': return `Snoozed ${messages(n)} until ${new Date(verb.until).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}. Back then, or when Aielia is next opened.`
  }
}

/** How each folder's unread count changes with an action (`sign` -1 takes it back), so the folder list follows without another read. */
export function unreadDelta(into: Readonly<Record<string, number>>, action: MailAction, sign: 1 | -1 = 1): Record<string, number> {
  const out = { ...into }
  for (const e of action.entries) {
    if (!e.before.read) for (const f of e.before.folderIds) out[f] = (out[f] ?? 0) - sign
    if (!e.after.read) for (const f of e.after.folderIds) out[f] = (out[f] ?? 0) + sign
  }
  return out
}

const SNOOZE_KEY = 'aielia-email-snoozed'
/** How often due snoozes are looked for while the screen is open. */
const WAKE_EVERY_MS = 30_000

/** The changes made from the screen: run them, keep the folder counts and the conversations that left the list right, offer Undo for the last one, and bring snoozed mail back. `keep` is false for the invented mailbox, which starts over each time. */
export function useMailActions(actions: MailboxActions, folders: readonly Folder[], onChange: () => void, keep = true, scope = `actions:${objectId(actions)}`) {
  // Kept outside the screen: a change that finishes after the screen was drawn again must still be remembered and reported.
  const stored = (): MailSnooze[] | undefined => { try { return readMailSnoozes(localStorage.getItem(SNOOZE_KEY)) } catch { return undefined } }
  const [snoozed, setSnoozedState] = useKept<MailSnooze[]>(keep ? 'snooze' : `snooze:${objectId(actions)}`, 'list', () => (keep ? stored() ?? [] : []))
  /** The list as it is now, not as it was when this screen was drawn. */
  const current = (): MailSnooze[] => (keep ? stored() ?? snoozed : snoozes.current)
  const snoozes = useRef(snoozed)
  snoozes.current = snoozed
  const setSnoozed = (next: MailSnooze[]): void => {
    snoozes.current = next
    setSnoozedState(next)
    if (keep) try { localStorage.setItem(SNOOZE_KEY, JSON.stringify(next)) } catch { /* no storage: they stay until the app closes */ }
  }
  const [offered, setOffered] = useKept<{ action: MailAction; text: string; threads: string[]; by: number } | undefined>(scope, 'undo', () => undefined)
  // Undo is only offered on the mailbox that made the change; a mailbox read again cannot take it back.
  const undo = offered?.by === objectId(actions) ? offered : undefined
  const setUndo = (next: (u: typeof offered) => typeof offered): void => setOffered(next)
  const [problem, setProblem] = useKept<string | undefined>(scope, 'problem', () => undefined)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [undone, setUndone] = useKept<ReadonlySet<string>>(scope, 'undone', () => new Set())

  /** `quiet` is for marking read on open: no bar, since the person did not ask for a change. */
  /** `tell` takes what went wrong instead of the line under the list, for a caller that says it where it was asked. */
  const apply = async (verb: MailboxVerb, on: readonly Pick<Message, 'id' | 'accountId' | 'threadId'>[], quiet = false, tell: (problem: string) => void = setProblem): Promise<MailAction | undefined> => {
    if (on.length === 0) return undefined
    if (!quiet) setProblem(undefined)
    let r: Awaited<ReturnType<MailboxActions['apply']>>
    try { r = await actions.apply(on[0]!.accountId, verb, on.map((m) => m.id)) } catch (e) {
      if (!quiet) tell(`That could not be done: ${e instanceof Error ? e.message : String(e)}`)
      return undefined
    }
    if (r.error && !quiet) tell(r.error)
    if (!r.action) return undefined
    const action = r.action
    if (r.snoozed?.length) setSnoozed([...current(), ...r.snoozed])
    setUnread((u) => unreadDelta(u, action))
    const threads = verb.type === 'read' ? [] : [...new Set(on.map((m) => m.threadId))]
    if (threads.length) setGone((g) => new Set([...g, ...threads]))
    if (!quiet) setUndo(() => ({ action, text: doneText(verb, action.entries.length, folders), threads, by: objectId(actions) }))
    onChange()
    return action
  }
  const undoLast = async (): Promise<void> => {
    if (undo) await takeBack(undo)
  }
  /** Takes one change back, whether or not it is still the one the bar offers. */
  const takeBack = async (last: { action: MailAction; threads: string[] }): Promise<boolean> => {
    setUndo((u) => (u?.action.id === last.action.id ? undefined : u))
    let done = true
    try {
      const all = await actions.undo(last.action.id)
      setUndone((u) => new Set([...u, last.action.id]))
      const stayed = new Set(all.conflicts.map((c) => c.messageId))
      setSnoozed(current().filter((s) => s.actionId !== last.action.id || stayed.has(s.messageId)))
      setGone((g) => new Set([...g].filter((t) => !last.threads.includes(t))))
      const left = new Set(all.conflicts.map((c) => c.messageId))
      setUnread((u) => unreadDelta(u, { ...last.action, entries: last.action.entries.filter((e) => !left.has(e.messageId)) }, -1))
      if (all.conflicts.length) setProblem(`${messages(all.conflicts.length)} changed since and ${all.conflicts.length === 1 ? 'was' : 'were'} left as ${all.conflicts.length === 1 ? 'it is' : 'they are'}.`)
    } catch (e) { done = false; setProblem(`That could not be undone: ${e instanceof Error ? e.message : String(e)}`) }
    onChange()
    return done
  }
  const waking = useRef(false)
  const wake = async (): Promise<void> => {
    const asked = current()
    if (waking.current || !asked.some((s) => s.until <= new Date().toISOString())) return
    waking.current = true
    try {
      const r = await actions.wake(asked)
      // Snoozes made while this ran are kept beside what is still waiting.
      setSnoozed([...r.pending, ...current().filter((s) => !asked.some((a) => a.messageId === s.messageId && a.actionId === s.actionId))])
      if (r.threadIds.length) {
        setUnread((u) => r.actions.reduce((acc, a) => unreadDelta(acc, a), u))
        setGone((g) => new Set([...g].filter((t) => !r.threadIds.includes(t))))
        onChange()
      }
    } catch { /* tried again on the next round */ } finally { waking.current = false }
  }
  const latestWake = useRef(wake)
  latestWake.current = wake
  useEffect(() => {
    void latestWake.current()
    const timer = setInterval(() => void latestWake.current(), WAKE_EVERY_MS)
    return () => clearInterval(timer)
  }, [actions])

  const hidden = new Set([...gone, ...snoozed.map((s) => s.threadId)])
  return { apply, undoLast, takeBack, undone, undo, problem, say: setProblem, unread, gone: hidden }
}

interface BarProps {
  can: MailboxAbilities
  folders: readonly Folder[]
  /** The folder the messages are in now: moving there is not offered. */
  here?: Folder
  onDo: (verb: MailboxVerb) => void
  /** A phone's row: archive and delete stay, everything else is in the one menu, with `extra` first. */
  compact?: boolean
  /** For the open message: whether it is unread, so only the change that applies is offered. Absent for selected rows, which may be mixed: both are. */
  unread?: boolean
  extra?: ReadonlyArray<{ label: string; run: () => void }>
}

/** Archive, delete and the rest, as icons: the same for the open message and for selected rows. Only what the account can do is offered. */
export function MailActionButtons({ can, folders, here, onDo, compact = false, unread, extra = [] }: BarProps): React.JSX.Element | null {
  const has = (kind: Folder['kind']): boolean => here?.kind !== kind && folders.some((f) => f.kind === kind && (!here || f.accountId === here.accountId))
  if (!can.move) return null
  const targets = folders.filter((f) => f.id !== here?.id && (!here || f.accountId === here.accountId) && (f.kind === 'custom' || f.kind === 'inbox'))
  const button = (icon: 'archive' | 'trash' | 'unread', label: string, verb: MailboxVerb): React.JSX.Element => (
    <button type="button" className="email__iconbtn" aria-label={label} title={label} onClick={() => onDo(verb)}><MailIcon name={icon} /></button>
  )
  const canSnooze = has('archive') && here?.kind !== 'trash' && here?.kind !== 'junk'
  return (
    <span className="mail-actions__icons">
      {has('archive') && button('archive', 'Archive', { type: 'archive' })}
      {can.trash && has('trash') && button('trash', 'Delete (moves to Trash)', { type: 'trash' })}
      {!compact && canSnooze && (
        <span className="mail-actions__more" title="Snooze">
          <MailIcon name="snooze" />
          <select aria-label="Snooze" value="" onChange={(e) => { if (e.target.value) onDo({ type: 'snooze', until: e.target.value }) }}>
            <option value="">Snooze until…</option>
            {snoozeChoices(new Date()).map((c) => <option key={c.label} value={c.until}>{c.label}</option>)}
          </select>
        </span>
      )}
      {!compact && unread !== true && button('unread', 'Mark unread', { type: 'read', read: false })}
      {(compact || unread !== false || has('junk') || targets.length > 0) && (
        <span className="mail-actions__more" title="More">
          <MailIcon name="more" />
          <select
            aria-label="More actions" value=""
            onChange={(e) => {
              const v = e.target.value
              if (v.startsWith('extra:')) extra[Number(v.slice(6))]?.run()
              else if (v.startsWith('snooze:')) onDo({ type: 'snooze', until: v.slice(7) })
              else if (v === 'unread') onDo({ type: 'read', read: false })
              else if (v === 'junk') onDo({ type: 'junk' })
              else if (v === 'read') onDo({ type: 'read', read: true })
              else if (v) onDo({ type: 'move', folderId: v })
            }}
          >
            <option value="">More…</option>
            {extra.map((x, i) => <option key={x.label} value={`extra:${i}`}>{x.label}</option>)}
            {compact && unread !== true && <option value="unread">Mark unread</option>}
            {unread !== false && <option value="read">Mark read</option>}
            {has('junk') && <option value="junk">Move to Junk</option>}
            {targets.map((f) => <option key={f.id} value={f.id}>Move to {f.name}</option>)}
            {compact && canSnooze && (
              <optgroup label="Snooze until">
                {snoozeChoices(new Date()).map((c) => <option key={c.label} value={`snooze:${c.until}`}>{c.label}</option>)}
              </optgroup>
            )}
          </select>
        </span>
      )}
    </span>
  )
}

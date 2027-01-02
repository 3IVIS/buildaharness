import { dateLocale } from '../shared-ui/language'
import { t as say } from '../messages/email'
import { useEffect, useRef, useState } from 'react'
import type { Folder, Message } from '@buildaharness/aielia'
import { readMailSnoozes, snoozeChoices, type MailAction, type MailSnooze, type MailboxAbilities, type MailboxActions, type MailboxVerb } from '@buildaharness/runtime/mail'
import { RowMenu } from '../shared-ui/RowMenu'
import { MailIcon } from './mail-ui'
import { objectId, useKept } from './kept'

const messageCount = (n: number): string => say('messageCount', { count: n })

/** What was done, in the words of the bar that offers Undo. */
function doneText(verb: MailboxVerb, n: number, folders: readonly Folder[]): string {
  switch (verb.type) {
    case 'archive': return say('archivedN', { messages: messageCount(n) })
    case 'trash': return say('movedTrash', { messages: messageCount(n) })
    case 'junk': return say('movedJunk', { messages: messageCount(n) })
    case 'move': return say('movedTo', { messages: messageCount(n), folder: folders.find((f) => f.id === verb.folderId)?.name ?? say('theFolder') })
    case 'read': return verb.read ? say('markedRead', { messages: messageCount(n) }) : say('markedUnread', { messages: messageCount(n) })
    case 'snooze': return say('snoozedUntil', { messages: messageCount(n), when: new Date(verb.until).toLocaleString(dateLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }) })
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
    // Said, because a snooze that is lost leaves the mail in Archive with nothing to bring it back.
    if (keep) try { localStorage.setItem(SNOOZE_KEY, JSON.stringify(next)) } catch { if (next.length) setProblem(say('thisDeviceWouldNotStore')) }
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
      if (!quiet) tell(say('couldNotBeDone', { reason: e instanceof Error ? e.message : String(e) }))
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
    setProblem(undefined)
    let was: typeof offered
    setUndo((u) => { if (u?.action.id !== last.action.id) return u; was = u; return undefined })
    let done = true
    try {
      const all = await actions.undo(last.action.id)
      setUndone((u) => new Set([...u, last.action.id]))
      const stayed = new Set(all.conflicts.map((c) => c.messageId))
      setSnoozed(current().filter((s) => s.actionId !== last.action.id || stayed.has(s.messageId)))
      setGone((g) => new Set([...g].filter((t) => !last.threads.includes(t))))
      const left = new Set(all.conflicts.map((c) => c.messageId))
      setUnread((u) => unreadDelta(u, { ...last.action, entries: last.action.entries.filter((e) => !left.has(e.messageId)) }, -1))
      if (all.conflicts.length) setProblem(say('changedLeft', { count: all.conflicts.length }))
    } catch (e) {
      done = false
      setProblem(say('couldNotBeUndone', { reason: e instanceof Error ? e.message : String(e) }))
      // What was not put back can be tried again, unless a newer change has taken the bar.
      setUndo((u) => u ?? was)
    }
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
  // Buttons, not a list to choose from: a closed list changes its value on an arrow key, and each choice here acts on the mail.
  const item = (label: string, verb: MailboxVerb, key = label): React.JSX.Element => <button key={key} type="button" onClick={() => onDo(verb)}>{label}</button>
  const snoozeItems = (): React.JSX.Element[] => snoozeChoices(new Date()).map((c) => item(c.label, { type: 'snooze', until: c.until }))
  return (
    <span className="mail-actions__icons">
      {has('archive') && button('archive', say('archiveWord'), { type: 'archive' })}
      {can.trash && has('trash') && button('trash', say('deleteToTrash'), { type: 'trash' })}
      {!compact && canSnooze && (
        <RowMenu lazy className="mail-actions__more" label={say('snooze')} title={say('snooze')} summary={<MailIcon name="snooze" />}>
          <span className="mail-actions__heading">{say('snoozeUntil')}</span>
          {snoozeItems()}
        </RowMenu>
      )}
      {!compact && unread !== true && button('unread', say('markUnread'), { type: 'read', read: false })}
      {(compact || unread !== false || has('junk') || targets.length > 0) && (
        <RowMenu lazy className="mail-actions__more" label={say('moreActions')} title={say('more2')} summary={<MailIcon name="more" />}>
          {extra.map((x) => <button key={x.label} type="button" onClick={x.run}>{x.label}</button>)}
          {compact && unread !== true && item(say('markUnread'), { type: 'read', read: false })}
          {unread !== false && item(say('markRead'), { type: 'read', read: true })}
          {has('junk') && item(say('moveToJunk'), { type: 'junk' })}
          {targets.map((f) => item(say('moveToNamed', { name: f.name }), { type: 'move', folderId: f.id }, f.id))}
          {compact && canSnooze && (
            <>
              <span className="mail-actions__heading">{say('snoozeUntil')}</span>
              {snoozeItems()}
            </>
          )}
        </RowMenu>
      )}
    </span>
  )
}

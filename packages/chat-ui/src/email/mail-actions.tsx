import { useState } from 'react'
import type { Folder, Message } from '@buildaharness/aielia'
import type { MailAction, MailboxAbilities, MailboxActions, MailboxVerb } from '@buildaharness/runtime/mail'
import { MailIcon } from './mail-ui'

const messages = (n: number): string => `${n} message${n === 1 ? '' : 's'}`

/** What was done, in the words of the bar that offers Undo. */
function doneText(verb: MailboxVerb, n: number, folders: readonly Folder[]): string {
  switch (verb.type) {
    case 'archive': return `Archived ${messages(n)}.`
    case 'trash': return `Moved ${messages(n)} to Trash.`
    case 'junk': return `Moved ${messages(n)} to Junk.`
    case 'move': return `Moved ${messages(n)} to ${folders.find((f) => f.id === verb.folderId)?.name ?? 'the folder'}.`
    case 'read': return `Marked ${messages(n)} as ${verb.read ? 'read' : 'unread'}.`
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

/** The changes made from the screen: run them, keep the folder counts and the conversations that left the list right, and offer Undo for the last one. */
export function useMailActions(actions: MailboxActions, folders: readonly Folder[], onChange: () => void) {
  const [undo, setUndo] = useState<{ action: MailAction; text: string; threads: string[] }>()
  const [problem, setProblem] = useState<string>()
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())

  /** `quiet` is for marking read on open: no bar, since the person did not ask for a change. */
  const apply = async (verb: MailboxVerb, on: readonly Message[], quiet = false): Promise<boolean> => {
    if (on.length === 0) return false
    if (!quiet) setProblem(undefined)
    const r = await actions.apply(on[0]!.accountId, verb, on.map((m) => m.id))
    if (r.error && !quiet) setProblem(r.error)
    if (!r.action) return false
    const action = r.action
    setUnread((u) => unreadDelta(u, action))
    const threads = verb.type === 'read' ? [] : [...new Set(on.map((m) => m.threadId))]
    if (threads.length) setGone((g) => new Set([...g, ...threads]))
    if (!quiet) setUndo({ action, text: doneText(verb, action.entries.length, folders), threads })
    onChange()
    return !r.error
  }
  const undoLast = async (): Promise<void> => {
    if (!undo) return
    const last = undo
    setUndo(undefined)
    try {
      const all = await actions.undo(last.action.id)
      setGone((g) => new Set([...g].filter((t) => !last.threads.includes(t))))
      const left = new Set(all.conflicts.map((c) => c.messageId))
      setUnread((u) => unreadDelta(u, { ...last.action, entries: last.action.entries.filter((e) => !left.has(e.messageId)) }, -1))
      if (all.conflicts.length) setProblem(`${messages(all.conflicts.length)} changed since and ${all.conflicts.length === 1 ? 'was' : 'were'} left as ${all.conflicts.length === 1 ? 'it is' : 'they are'}.`)
    } catch (e) { setProblem(`That could not be undone: ${e instanceof Error ? e.message : String(e)}`) }
    onChange()
  }
  return { apply, undoLast, undo, problem, say: setProblem, unread, gone }
}

interface BarProps {
  can: MailboxAbilities
  folders: readonly Folder[]
  /** The folder the messages are in now: moving there is not offered. */
  here?: Folder
  onDo: (verb: MailboxVerb) => void
}

/** Archive, delete and the rest, as icons: the same for the open message and for selected rows. Only what the account can do is offered. */
export function MailActionButtons({ can, folders, here, onDo }: BarProps): React.JSX.Element | null {
  const has = (kind: Folder['kind']): boolean => here?.kind !== kind && folders.some((f) => f.kind === kind && (!here || f.accountId === here.accountId))
  if (!can.move) return null
  const targets = folders.filter((f) => f.id !== here?.id && (!here || f.accountId === here.accountId) && (f.kind === 'custom' || f.kind === 'inbox'))
  const button = (icon: 'archive' | 'trash' | 'unread', label: string, verb: MailboxVerb): React.JSX.Element => (
    <button type="button" className="email__iconbtn" aria-label={label} title={label} onClick={() => onDo(verb)}><MailIcon name={icon} /></button>
  )
  return (
    <span className="mail-actions__icons">
      {has('archive') && button('archive', 'Archive', { type: 'archive' })}
      {can.trash && has('trash') && button('trash', 'Delete (moves to Trash)', { type: 'trash' })}
      {button('unread', 'Mark unread', { type: 'read', read: false })}
      {(has('junk') || targets.length > 0) && (
        <span className="mail-actions__more" title="More">
          <MailIcon name="more" />
          <select
            aria-label="More actions" value=""
            onChange={(e) => {
              const v = e.target.value
              if (v === 'junk') onDo({ type: 'junk' })
              else if (v === 'read') onDo({ type: 'read', read: true })
              else if (v) onDo({ type: 'move', folderId: v })
            }}
          >
            <option value="">More…</option>
            <option value="read">Mark read</option>
            {has('junk') && <option value="junk">Move to Junk</option>}
            {targets.map((f) => <option key={f.id} value={f.id}>Move to {f.name}</option>)}
          </select>
        </span>
      )}
    </span>
  )
}

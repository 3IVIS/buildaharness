import { messages } from '../i18n'
import { replyItemId, sortTodo, waitingItemId, type ScoredTodo, type TodoCorrection } from './mail-todo'
import type { Address, Folder, Message } from './model'

const words = messages('runtime.mail-followup', {
  someone: 'someone',
  noSubject: '(no subject)',
  waitingOn: 'Waiting on {who}: {subject}',
  noAnswer: { one: 'You wrote {count} day ago and have no answer.', other: 'You wrote {count} days ago and have no answer.' },
})

/**
 * The part `mail_followup`: mail the owner sent that nobody has answered comes back on the to-do list after the time the owner chose. It is found from the
 * records alone (who wrote last, and when), with no model call and no reading of words. What a review already judged to need no answer is left out, and the
 * owner can say the same for one conversation. It only lists: nothing is written or sent. Pure, no `node:*` and no DOM imports.
 */

export const FOLLOW_UP_DAYS = [2, 4, 7, 14] as const
export const DEFAULT_FOLLOW_UP_DAYS = 4
/** Older silence than this is not brought back: it would fill the list with mail long given up on. */
export const FOLLOW_UP_MAX_AGE_DAYS = 60

export interface Unanswered {
  threadId: string
  /** The owner's last message of the conversation. */
  message: Message
  to: Address[]
  days: number
}

export interface UnansweredView {
  /** Waiting longer than the chosen time. */
  due: Unanswered[]
  /** Conversations seen here where the owner wrote last but not long enough ago, or where the other side has since answered. */
  notDue: Set<string>
}

export interface UnansweredOptions {
  folders: readonly Pick<Folder, 'id' | 'kind'>[]
  ownAddresses: readonly string[]
  afterDays: number
  now: string
}

const lc = (s: string): string => s.trim().toLowerCase()
const DAY = 86_400_000

export function unansweredMail(messages: readonly Message[], o: UnansweredOptions): UnansweredView {
  const own = new Set(o.ownAddresses.map(lc))
  const gone = new Set(o.folders.filter((f) => f.kind === 'trash' || f.kind === 'junk' || f.kind === 'drafts').map((f) => f.id))
  const last = new Map<string, Message>()
  for (const m of messages) {
    if (m.flags.draft || m.folderIds.some((f) => gone.has(f))) continue
    const at = last.get(m.threadId)
    if (!at || Date.parse(m.date) > Date.parse(at.date)) last.set(m.threadId, m)
  }
  const due: Unanswered[] = []
  const notDue = new Set<string>()
  for (const [threadId, m] of last) {
    const to = [...m.to, ...m.cc].filter((a) => !own.has(lc(a.address)))
    const days = Math.floor((Date.parse(o.now) - Date.parse(m.date)) / DAY)
    if (own.has(lc(m.from.address)) && to.length > 0 && days >= o.afterDays && days <= FOLLOW_UP_MAX_AGE_DAYS) due.push({ threadId, message: m, to, days })
    else notDue.add(threadId)
  }
  return { due: due.sort((a, b) => b.days - a.days || a.threadId.localeCompare(b.threadId)), notDue }
}

const who = (to: readonly Address[]): string => to[0]?.name ?? to[0]?.address ?? words('someone')

/** The to-do list with the unanswered mail in it: a waiting item comes back only once its time has passed, and is dropped when the owner said no reply is needed. */
export function withFollowUps(
  items: readonly ScoredTodo[], view: UnansweredView,
  o: { now: string; notWaiting?: ReadonlySet<string>; corrections?: readonly TodoCorrection[] },
): ScoredTodo[] {
  const dismissed = (u: Unanswered): boolean => !!o.corrections?.some((c) => c.threadId === u.threadId && c.kind === 'no_reply_needed' && Date.parse(c.at) >= Date.parse(u.message.date))
  const due = new Map(view.due.filter((u) => !dismissed(u) && !o.notWaiting?.has(u.threadId)).map((u) => [u.threadId, u]))
  const out: ScoredTodo[] = []
  const have = new Set<string>()
  for (const i of items) {
    const u = i.threadId ? due.get(i.threadId) : undefined
    if (i.kind === 'waiting' && i.origin === 'triage') {
      // Not yet time, answered, or dismissed: it stays off. A conversation whose mail is not loaded here is left as it was.
      if (!u && i.threadId && (view.notDue.has(i.threadId) || view.due.some((d) => d.threadId === i.threadId))) continue
      if (u) { out.push({ ...i, sentAt: u.message.date }); have.add(u.threadId); continue }
    }
    // A reply item still open already stands for the conversation; a finished one gives way to the waiting item.
    if (u && i.id === replyItemId(u.threadId) && i.status === 'open') have.add(u.threadId)
    out.push(i)
  }
  for (const u of due.values()) {
    if (have.has(u.threadId)) continue
    const id = waitingItemId(u.threadId)
    const rest = out.findIndex((i) => i.id === id)
    if (rest >= 0) out.splice(rest, 1)
    out.push({
      id, threadId: u.threadId, title: words('waitingOn', { who: who(u.to), subject: u.message.subject.trim() || words('noSubject') }), origin: 'triage', status: 'open', group: 'schedule',
      reason: words('noAnswer', { count: u.days }), createdAt: o.now, kind: 'waiting', priorityScore: 50, urgencyScore: Math.min(60, 10 + u.days * 5), corrected: false, sentAt: u.message.date,
    })
  }
  return sortTodo(out)
}

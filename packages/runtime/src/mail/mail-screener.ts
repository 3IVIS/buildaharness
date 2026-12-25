import type { SenderKind } from './mail-senders'
import type { Folder, Message } from './model'

/**
 * The part `mail_screener`: mail from someone new is grouped so the owner can allow or block the sender. Who is new is read from the records (first seen
 * lately, never written to, nothing of theirs filed away); what is suggested comes from the sender's kind as a review already judged it, and only the
 * owner decides. It moves nothing itself. Pure, no `node:*` and no DOM imports.
 */

export const NEW_SENDER_DAYS = 30

export interface SenderDecision { sender: string; decision: 'allow' | 'block'; at: string }
export interface SenderSuggestion { decision: 'allow' | 'block'; reason: string }
export interface ScreenedSender {
  sender: string
  name?: string
  /** Their newest message, and every message of theirs in the inbox. */
  subject: string
  threadId: string
  messages: Message[]
  suggestion?: SenderSuggestion
}

export interface ScreenerOptions {
  folders: readonly Pick<Folder, 'id' | 'kind'>[]
  ownAddresses: readonly string[]
  decisions: readonly SenderDecision[]
  /** What a review judged each sender to be, by lower-case address. */
  records?: ReadonlyMap<string, { kind: SenderKind; reason: string }>
  now: string
  sinceDays?: number
}

const lc = (s: string): string => s.trim().toLowerCase()

const suggestionFor = (r: { kind: SenderKind; reason: string } | undefined): SenderSuggestion | undefined =>
  !r || r.kind === 'unknown' ? undefined : { decision: r.kind === 'suspicious' || r.kind === 'cold_outreach' ? 'block' : 'allow', reason: r.reason }

interface Seen { first: number; inbox: Message[]; kept: boolean }

function bySender(messages: readonly Message[], o: Pick<ScreenerOptions, 'folders' | 'ownAddresses'>): { senders: Map<string, Seen>; written: Set<string> } {
  const own = new Set(o.ownAddresses.map(lc))
  const kind = new Map(o.folders.map((f) => [f.id, f.kind]))
  const senders = new Map<string, Seen>()
  const written = new Set<string>()
  for (const m of messages) {
    const from = lc(m.from.address)
    if (own.has(from)) { if (!m.flags.draft) for (const a of [...m.to, ...m.cc]) written.add(lc(a.address)); continue }
    const s = senders.get(from) ?? { first: Infinity, inbox: [], kept: false }
    s.first = Math.min(s.first, Date.parse(m.date))
    if (m.folderIds.some((f) => kind.get(f) === 'inbox')) s.inbox.push(m)
    else if (m.folderIds.some((f) => kind.get(f) === 'custom' || kind.get(f) === 'archive')) s.kept = true
    senders.set(from, s)
  }
  return { senders, written }
}

function row(sender: string, inbox: Message[], suggestion?: SenderSuggestion): ScreenedSender {
  const messages = [...inbox].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const newest = messages[0]!
  return { sender, ...(newest.from.name ? { name: newest.from.name } : {}), subject: newest.subject, threadId: newest.threadId, messages, ...(suggestion ? { suggestion } : {}) }
}

const newestFirst = (a: ScreenedSender, b: ScreenedSender): number => Date.parse(b.messages[0]!.date) - Date.parse(a.messages[0]!.date) || a.sender.localeCompare(b.sender)

/** Senders in the inbox that are new and not yet decided, and blocked senders whose mail is in the inbox again. */
export function screenSenders(messages: readonly Message[], o: ScreenerOptions): { fresh: ScreenedSender[]; blocked: ScreenedSender[] } {
  const decided = new Map(o.decisions.map((d) => [d.sender, d.decision]))
  const { senders, written } = bySender(messages, o)
  const since = Date.parse(o.now) - (o.sinceDays ?? NEW_SENDER_DAYS) * 86_400_000
  const fresh: ScreenedSender[] = []
  const blocked: ScreenedSender[] = []
  for (const [sender, s] of senders) {
    if (s.inbox.length === 0) continue
    if (decided.get(sender) === 'block') blocked.push(row(sender, s.inbox))
    else if (!decided.has(sender) && !written.has(sender) && !s.kept && s.first >= since) fresh.push(row(sender, s.inbox, suggestionFor(o.records?.get(sender))))
  }
  return { fresh: fresh.sort(newestFirst), blocked: blocked.sort(newestFirst) }
}

export function decideSender(decisions: readonly SenderDecision[], sender: string, decision: SenderDecision['decision'], at: string): SenderDecision[] {
  return [...decisions.filter((d) => d.sender !== lc(sender)), { sender: lc(sender), decision, at }]
}

export const forgetSender = (decisions: readonly SenderDecision[], sender: string): SenderDecision[] => decisions.filter((d) => d.sender !== lc(sender))

/** Decisions as kept between sessions; anything unreadable is dropped. */
export function readSenderDecisions(raw: string | null | undefined): SenderDecision[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(list) ? list.filter((d): d is SenderDecision => !!d && typeof d.sender === 'string' && typeof d.at === 'string' && (d.decision === 'allow' || d.decision === 'block')) : []
  } catch { return [] }
}

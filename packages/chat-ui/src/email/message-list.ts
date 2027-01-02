import { groupListRows, itemIndices, nextActive, rangeKeys, scrollToRow, todayOrEarlier, windowRange, type ListRow as RuntimeListRow, type NavKey, type WindowRange } from '@buildaharness/runtime'
import { t as say } from '../messages/email'
import { describeChange, groupConversations, type BulkPreview, type Message, type Triage } from '@buildaharness/aielia'

/** One line of the message list: a message, or the thread it stands for when the list is threaded. */
export interface ListItem {
  /** The id the row stands for: the latest message's id (flat) or the thread's latest message (threaded). */
  id: string
  threadId: string
  latest: Message
  /** How many messages the row stands for (1 when flat). */
  count: number
  unread: boolean
  /** Ids of every message the row stands for; a bulk change on the row applies to all of them. */
  messageIds: string[]
}

export type ListRow = RuntimeListRow<ListItem>

const byNewest = (a: Message, b: Message): number => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1)

/** Newest first. Threaded: one item per thread, placed by its latest message. */
export function buildItems(messages: readonly Message[], threaded: boolean): ListItem[] {
  const sorted = [...messages].sort(byNewest)
  if (!threaded) return sorted.map((m) => ({ id: m.id, threadId: m.threadId, latest: m, count: 1, unread: !m.flags.read, messageIds: [m.id] }))
  // One row per conversation: the provider's thread ids, reconciled structurally (a Sent copy joins its conversation).
  const conv = groupConversations(sorted)
  const byThread = new Map<string, Message[]>()
  for (const m of sorted) {
    const key = conv.get(m.id) ?? m.threadId
    const g = byThread.get(key)
    if (g) g.push(m)
    else byThread.set(key, [m])
  }
  return [...byThread.values()].map((g) => ({
    id: g[0].id, threadId: g[0].threadId, latest: g[0], count: g.length, unread: g.some((m) => !m.flags.read), messageIds: g.map((m) => m.id),
  }))
}

/** Today, then Earlier. Header rows are part of the row sequence so the window counts them. */
export function groupRows(items: readonly ListItem[], now: Date): ListRow[] {
  return groupListRows(items, (item) => todayOrEarlier(item.latest.date, now), (item) => item.id)
}

export { windowRange, scrollToRow, itemIndices, nextActive }
export type { WindowRange, NavKey }

/** Ids of the item rows between two row indexes, inclusive (a shift-extended selection). */
export function rangeIds(rows: readonly ListRow[], a: number, b: number): string[] {
  return rangeKeys(rows, a, b, (item) => item.id)
}

const CATEGORY_WORD: Partial<Record<Triage['category'], 'catNewsletter' | 'catReceipt' | 'catNotification' | 'catPromotion'>> = { newsletter: 'catNewsletter', receipt: 'catReceipt', notification: 'catNotification', promotion: 'catPromotion' }

/** The word on a row for its triage: the one thing the user most needs to know. */
export function triageLabel(t: Triage | undefined): string | undefined {
  if (!t) return undefined
  if (t.needsReply) return say('rowNeedsReply')
  if (t.waitingOn) return say('rowWaiting')
  if (t.priority === 'high') return say('rowImportant')
  if (t.category === 'person' || t.category === 'other') return undefined
  const key = CATEGORY_WORD[t.category]
  return key ? say(key) : t.category[0].toUpperCase() + t.category.slice(1)
}

export { describeChange }

/** Ids of the list items a preview touches (a threaded row is touched when any of its messages is). */
export function highlightedItemIds(preview: BulkPreview | undefined, items: readonly ListItem[]): Set<string> {
  const out = new Set<string>()
  if (!preview) return out
  const touched = new Set(preview.rows.map((r) => r.messageId))
  for (const it of items) if (it.messageIds.some((id) => touched.has(id))) out.add(it.id)
  return out
}

// The saved conversations of a chat app: which there are, what each is called and when it was last used. The messages themselves stay where the
// session store keeps them, under each conversation's id; this is only the list, kept in the same memory store, so it goes when that store goes.
import { messages } from '../i18n'
import type { MemoryAdapter } from '../memory/adapter'

const english = {
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier',
}
const t = messages('runtime.chat-days', english)

export interface Conversation {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

/** The longest title taken from a first message, or typed. */
export const CONVERSATION_TITLE_MAX = 60
export const UNTITLED_CONVERSATION = 'Untitled chat'

/** A title from a message: its first line with words in it, cut at a word where one is near the end. */
export function conversationTitle(text: string): string {
  const line = text.split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).find((l) => l.length > 0) ?? ''
  if (!line) return UNTITLED_CONVERSATION
  if (line.length <= CONVERSATION_TITLE_MAX) return line
  const cut = line.slice(0, CONVERSATION_TITLE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${space > CONVERSATION_TITLE_MAX / 2 ? cut.slice(0, space) : cut}…`
}

export type ConversationGroup = { label: string; items: Conversation[] }

/** The list by day of last use, in the reader's local time; empty days are left out. `items` are expected newest first. */
export function groupConversationsByDay(items: readonly Conversation[], now: Date): ConversationGroup[] {
  const day = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = day(now)
  const yesterday = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const groups: ConversationGroup[] = [{ label: t('today'), items: [] }, { label: t('yesterday'), items: [] }, { label: t('earlier'), items: [] }]
  for (const item of items) {
    const at = day(new Date(item.updatedAt))
    groups[at >= today ? 0 : at >= yesterday ? 1 : 2]!.items.push(item)
  }
  return groups.filter((g) => g.items.length > 0)
}

export const CONVERSATION_LIST_KEY = 'conversation-list'

export interface ConversationList {
  /** Newest use first. */
  list(): Promise<Conversation[]>
  /** Adds the conversation (titled from `firstMessage`) or marks it used now; a title already there is kept. */
  touch(id: string, firstMessage: string): Promise<void>
  /** Renames a listed conversation; blank text or an unknown id changes nothing. */
  rename(id: string, title: string): Promise<void>
  remove(id: string): Promise<void>
}

export function createConversationList(memory: MemoryAdapter, now: () => Date = () => new Date()): ConversationList {
  const read = async (): Promise<Conversation[]> => {
    const stored = await memory.get(CONVERSATION_LIST_KEY)
    return Array.isArray(stored) ? (stored as Conversation[]).filter((c) => typeof c?.id === 'string') : []
  }
  // One change at a time, so two changes made together do not drop each other's.
  let tail: Promise<unknown> = Promise.resolve()
  const change = (edit: (items: Conversation[]) => Conversation[]): Promise<void> => {
    const run = tail.then(async () => { await memory.set(CONVERSATION_LIST_KEY, edit(await read())) })
    tail = run.catch(() => undefined)
    return run
  }
  return {
    list: async () => (await read()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    touch: (id, firstMessage) => change((items) => {
      const at = now().toISOString()
      return items.some((c) => c.id === id)
        ? items.map((c) => (c.id === id ? { ...c, updatedAt: at } : c))
        : [...items, { id, title: conversationTitle(firstMessage), createdAt: at, updatedAt: at }]
    }),
    rename: (id, title) => {
      const clean = title.trim().replace(/\s+/g, ' ').slice(0, CONVERSATION_TITLE_MAX)
      return clean ? change((items) => items.map((c) => (c.id === id ? { ...c, title: clean } : c))) : Promise.resolve()
    },
    remove: (id) => change((items) => items.filter((c) => c.id !== id)),
  }
}

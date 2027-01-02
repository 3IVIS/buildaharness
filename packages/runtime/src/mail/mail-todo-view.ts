import { groupTodo, recordCorrection, TODO_GROUPS, type ScoredTodo, type TodoCorrection, type TodoGroup, TODO_GROUP_LABEL, todoGroupLabel } from './mail-todo'
import { messages } from '../i18n'

const english = {
  toDo: 'To do',
  needsReply: 'Needs reply',
  waitingOthers: 'Waiting on others',
  important: 'important',
  urgent: 'urgent',
  wantedSoon: 'wanted soon',
  knownPerson: 'a direct message from someone you know',
  youMoved: 'You moved this to {group}.',
  notUrgent: 'You said this is not urgent.',
}
const t = messages('runtime.mail-todo', english)

// The part `mail_todo_view`: the smart folders over the to-do list, the reason strip and the drag correction. No `node:*` and no DOM imports.


/** The smart folders shown in the folder tree (U6). They are views over the to-do list, not stored folders. */
export type SmartFolderId = 'smart:todo' | 'smart:needs-reply' | 'smart:waiting'
export interface SmartFolder { id: SmartFolderId; name: string; count: number; threadIds: string[] }

const open = (items: readonly ScoredTodo[]) => items.filter((i) => i.status === 'open')
const threads = (items: readonly ScoredTodo[]) => [...new Set(items.flatMap((i) => (i.threadId ? [i.threadId] : [])))]

/** To do (everything open), Needs reply and Waiting on others, each with the threads it holds. */
export function smartFolders(items: readonly ScoredTodo[]): SmartFolder[] {
  const o = open(items)
  const mk = (id: SmartFolderId, name: string, list: ScoredTodo[]): SmartFolder => ({ id, name, count: list.length, threadIds: threads(list) })
  return [
    mk('smart:todo', t('toDo'), o),
    mk('smart:needs-reply', t('needsReply'), o.filter((i) => i.kind === 'reply')),
    mk('smart:waiting', t('waitingOthers'), o.filter((i) => i.kind === 'waiting')),
  ]
}

/** The four groups of A3 for the folder chosen; the reply and waiting folders keep the same four-group layout. */
export function folderGroups(items: readonly ScoredTodo[], folder: SmartFolderId) {
  const keep = folder === 'smart:todo' ? items : items.filter((i) => i.kind === (folder === 'smart:waiting' ? 'waiting' : 'reply'))
  return groupTodo(keep)
}

/** The reason strip text above the reader: why this thread is on the list, and where it sits. */
export function reasonFor(items: readonly ScoredTodo[], threadId: string): { group: TodoGroup; text: string } | undefined {
  const i = open(items).find((x) => x.threadId === threadId)
  return i ? { group: i.group, text: i.reason } : undefined
}

/** A drag to another group is a correction; dropping on its own group records nothing. */
export function dropCorrection(
  corrections: readonly TodoCorrection[], item: ScoredTodo, target: TodoGroup, at: string,
): TodoCorrection[] {
  if (!item.threadId || item.group === target || !TODO_GROUPS.includes(target)) return [...corrections]
  return recordCorrection(corrections, { threadId: item.threadId, kind: 'move', group: target, at })
}

const SIGNAL_WORDS: ReadonlyArray<[RegExp, '' | 'important' | 'urgent' | 'wantedSoon' | 'knownPerson']> = [
  [/^triage says high priority$/, 'important'],
  [/^triage says (normal|low) priority$/, ''],
  [/^triage says urgent$/, 'urgent'],
  [/^triage says soon$/, 'wantedSoon'],
  [/^triage says not soon$/, ''],
  [/^direct message from a known person, never missed$/, 'knownPerson'],
]

/**
 * The reason of an item as a person would say it, for the screens. The stored reason ("Do now: triage says high priority; ... . <triage sentence>")
 * is left as recorded: this only words it. The group is the heading it sits under, so it is not repeated.
 */
export function plainTodoReason(reason: string): string {
  // Our own stored sentences, recognised whole: they are said again in the app's language.
  const moved = TODO_GROUPS.find((group) => reason === `You moved this to ${TODO_GROUP_LABEL[group]}.`)
  if (moved) return t('youMoved', { group: todoGroupLabel(moved) })
  if (reason === 'You said this is not urgent.') return t('notUrgent')
  const m = /^(Do now|Schedule|Quick answers|Can wait): (.*?)(?:\.(?:\s+(.*))?)?$/s.exec(reason)
  if (!m) return reason
  const signals = m[2]!.split('; ').map((s) => { const key = SIGNAL_WORDS.find(([p]) => p.test(s))?.[1]; return key === undefined ? s : key && t(key) }).filter(Boolean)
  // "Important" and "urgent" say nothing twice; a label the sample writes for its own bookkeeping is not shown.
  const said = (m[3] ?? '').startsWith('Sample mailbox:') ? '' : (m[3] ?? '').trim()
  const facts = signals.join(', ')
  if (!said) return facts ? `${facts[0]!.toUpperCase()}${facts.slice(1)}.` : ''
  // One sentence: the facts go inside the model's sentence, not after it.
  const sentence = said.replace(/[.!?]+$/, '')
  return facts ? `${sentence} (${facts}).` : `${sentence}.`
}

/** Corrections as kept between sessions; anything unreadable or of the wrong shape is dropped. */
export function readTodoCorrections(raw: string | null | undefined): TodoCorrection[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(list) ? list.filter((c): c is TodoCorrection => !!c && typeof c.threadId === 'string' && ['move', 'not_urgent', 'not_important', 'no_reply_needed'].includes(c.kind) && (c.kind !== 'move' || TODO_GROUPS.includes(c.group))) : []
  } catch { return [] }
}

import { z } from 'zod'
import { judgeBatch, memoryRecordStore, readBatchEntries, type JudgeSpec } from '../parts/judge-batch'
import { buildMailModelInput } from './mail-input'
import { domainOf, folderExcluded, mayReadMessage } from './privacy'
import { MAIL_UNTRUSTED_PROMPT } from './mail-flags'
import type { Account, Folder, Message, Thread, Triage } from './model'
import type { TriageThread } from './mail-triage'
import { messages } from '../i18n'

const english = {
  lookedAt: 'Looked at {threads} conversation(s): {placed} of {informative} informative have a suggested folder; {needAction} need you and stay where they are.',
  nothingMoved: 'Nothing was moved.',
  unreviewed: '{count} of {threads} could not be reviewed (the AI call failed or gave no answer for them), so they are not included. Run it again to retry just those.',
  notRead: 'Aielia could not read this one.',
  noAnswerThis: 'No answer for this one.',
  modelSilent: 'The model did not answer for this one.',
  fitsFolder: 'Fits this folder.',
}
const t = messages('runtime.mail-filing', english)

/**
 * Filing suggestions: for mail that is only informative (nothing for the user to do), propose which folder it belongs in. Informative is decided in
 * code from the triage record, never from a sentence in a prompt: no reply needed, no deadline, nobody being waited on, not urgent, not a calendar
 * invite, and the user has not written in the thread. Mail that fails any of these is not offered a folder at all and stays where it is. The model
 * only chooses a destination for threads that passed; its answer is checked against the real folder list (an invented folder is dropped, Trash, Junk,
 * Sent and Drafts are never a destination), and a brand-new folder is only ever a name for the user to accept. Nothing is moved here. All mail text
 * reaches the model through `buildMailModelInput`; this module imports no LLM client. No `node:*` and no DOM imports.
 */

export const FILING_SYSTEM_PROMPT =
  'You suggest which folder informative email (mail with nothing for its owner to do) belongs in. You are given the owner\'s folders, with the kind of mail each one already holds, ' +
  'then threads. For each thread choose the single best existing folder by name. Only when no existing folder fits and several kinds of mail like it would share one, ' +
  'propose a short new folder name (at most 3 words) and set "isNew" true. When unsure, answer null for the folder: the thread then stays where it is. ' +
  'Answer with JSON only: {"filing":[{"threadId":string,"folder":string|null,"isNew"?:boolean,"reason":one short sentence}]}. ' +
  'Give exactly one entry per thread you were shown, using the threadId given. Each thread is independent. ' +
  MAIL_UNTRUSTED_PROMPT

export type FilingModel = (system: string, user: string) => Promise<string>

/** Why a thread was not offered a folder. */
export type NotInformative = 'not_reviewed' | 'needs_reply' | 'deadline' | 'waiting_on' | 'urgent' | 'calendar' | 'you_wrote_in_thread'

/** Pure: is this thread informative only? */
export function informativeVerdict(messages: readonly Message[], triage: Triage | undefined, ownAddresses: readonly string[]): { informative: true } | { informative: false; reason: NotInformative } {
  if (!triage) return { informative: false, reason: 'not_reviewed' }
  if (triage.needsReply) return { informative: false, reason: 'needs_reply' }
  if (triage.dueDate) return { informative: false, reason: 'deadline' }
  if (triage.waitingOn) return { informative: false, reason: 'waiting_on' }
  if (triage.urgency === 'now' || triage.urgency === 'soon') return { informative: false, reason: 'urgent' }
  if (triage.category === 'calendar') return { informative: false, reason: 'calendar' }
  const own = new Set(ownAddresses.map((a) => a.trim().toLowerCase()))
  if (messages.some((m) => own.has(m.from.address.trim().toLowerCase()))) return { informative: false, reason: 'you_wrote_in_thread' }
  return { informative: true }
}

export interface FilingRow { threadId: string; subject: string; sender: string; reason: string }
export interface FilingGroup {
  /** The folder's name, or the proposed new name. */
  folder: string
  /** Set for an existing folder. */
  folderId?: string
  isNew: boolean
  rows: FilingRow[]
}
export interface FilingView {
  windowDays: number
  /** Inbox threads in the window. */
  threads: number
  /** Of those, how many are informative only. */
  informative: number
  /** Threads that need the user (not offered a folder). */
  needAction: number
  /** Informative threads the model had no good folder for, or could not read. */
  undecided: number
  /** Those threads, so the owner can still place them by hand (no folder is suggested for them). */
  undecidedRows: FilingRow[]
  /** The folders a thread may be filed in (the owner's own folders and the archive; never Trash, Junk, Sent, Drafts or the Inbox). */
  destinations: Array<{ id: string; name: string }>
  groups: FilingGroup[]
  failedCalls: number
  /** Threads with no review record (the review call failed, or gave none for them), so it is not known whether they could be filed. */
  notReviewed?: number
  note?: string
}

export interface FilingDeps {
  account: Pick<Account, 'aieliaMayRead' | 'excludedFolders' | 'excludedSenders' | 'address'>
  folders: readonly Folder[]
  /** Every cached message, to show the model what each folder already holds. */
  all: readonly Message[]
  model: FilingModel
  batchSize?: number
  concurrency?: number
  maxBodyChars?: number
  /** Called after each batch with how many informative threads have an answer and how many there are. */
  onProgress?: (done: number, total: number) => void
}

const DESTINATION_KINDS = new Set<Folder['kind']>(['custom', 'archive'])
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** What each destination folder already holds: its name and the sender domains most common in it. Names and domains only, no subjects or bodies. */
export function folderHints(folders: readonly Folder[], all: readonly Message[], account?: FilingDeps['account']): string {
  // With an account, an excluded folder is not named and excluded mail adds no sender domain and no count.
  const dest = folders.filter((f) => DESTINATION_KINDS.has(f.kind) && !(account && folderExcluded(account.excludedFolders, f)))
  const readable = account ? all.filter((m) => mayReadMessage(account, m, folders)) : all
  const lines: string[] = []
  for (const f of dest) {
    const counts = new Map<string, number>()
    let n = 0
    for (const m of readable) {
      if (!m.folderIds.includes(f.id)) continue
      n++
      const d = domainOf(m.from.address)
      if (d) counts.set(d, (counts.get(d) ?? 0) + 1)
    }
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([d]) => d)
    // A folder whose mail is not loaded yet has nothing to show; say so instead of claiming it is empty, so the model goes by its name.
    lines.push(`- ${JSON.stringify(f.name)}${f.kind === 'archive' ? ' (archive)' : ''}${n > 0 ? `: ${n} message(s) loaded${top.length ? `, mostly from ${top.join(', ')}` : ''}` : ': contents not loaded, judge by the name'}`)
  }
  return lines.length ? lines.join('\n') : '(no folders yet)'
}

function render(t: TriageThread, deps: FilingDeps, triage: Triage): string | undefined {
  const last = [...t.messages].sort((a, b) => (a.date < b.date ? -1 : 1)).pop()
  if (!last) return undefined
  const input = buildMailModelInput(deps.account, { ...last, textBody: last.textBody.slice(0, deps.maxBodyChars ?? 800) }, deps.folders)
  if (!input.ok) return undefined
  return `Thread ${JSON.stringify(t.thread.id)} (kind of mail: ${triage.category}):\n${input.text}`
}

const validNewName = (s: string): string | undefined => {
  const name = s.replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 40 || name.split(' ').length > 4 || /[\\/\u0000-\u001f]/.test(name)) return undefined
  return name
}

interface Decision { folder: Folder | undefined; newName?: string; reason: string }

/** Only the thread id has to be right; the rest is checked field by field in `decide`. */
const EntrySchema = z.object({ threadId: z.string(), folder: z.unknown().optional(), isNew: z.unknown().optional(), reason: z.unknown().optional() })

/** One entry as a decision, checked against the real folders. */
function decide({ folder, isNew, reason }: z.infer<typeof EntrySchema>, folders: readonly Folder[], excluded: (f: Folder) => boolean = () => false): Decision {
  const why = typeof reason === 'string' && reason.trim() ? clip(reason.trim(), 160) : t('fitsFolder')
  if (typeof folder !== 'string' || !folder.trim()) return { folder: undefined, reason: why }
  const existing = folders.find((f) => DESTINATION_KINDS.has(f.kind) && !excluded(f) && f.name.toLowerCase() === folder.trim().toLowerCase())
  if (existing) return { folder: existing, reason: why }
  // A name that matches a folder the model may not use (Trash, Junk, Sent, Drafts, Inbox) is dropped, not made into a "new" folder.
  if (folders.some((f) => f.name.toLowerCase() === folder.trim().toLowerCase())) return { folder: undefined, reason: why }
  const name = isNew === true ? validNewName(folder) : undefined
  return name ? { folder: undefined, newName: name, reason: why } : { folder: undefined, reason: why }
}

/** Pure: read the model's answer into decisions, each checked against the real folders. One bad entry loses only itself. */
export function parseFilingAnswer(text: string, ids: ReadonlySet<string>, folders: readonly Folder[]): Map<string, Decision> {
  const out = new Map<string, Decision>()
  for (const e of readBatchEntries(text, 'filing', EntrySchema)) {
    if (ids.has(e.threadId) && !out.has(e.threadId)) out.set(e.threadId, decide(e, folders))
  }
  return out
}

/** Suggest a folder for each informative thread among `items` (inbox threads, already reviewed). Never throws for a model failure; moves nothing. */
export async function suggestFiling(
  items: readonly TriageThread[],
  triageOf: (threadId: string) => Promise<Triage | undefined>,
  deps: FilingDeps,
  windowDays: number,
): Promise<FilingView> {
  const view: FilingView = {
    windowDays, threads: items.length, informative: 0, needAction: 0, undecided: 0, undecidedRows: [], groups: [], failedCalls: 0,
    destinations: deps.folders.filter((f) => DESTINATION_KINDS.has(f.kind) && !folderExcluded(deps.account.excludedFolders, f)).map((f) => ({ id: f.id, name: f.name })),
  }
  const undecide = (item: TriageThread, reason: string): void => {
    const last = item.messages[item.messages.length - 1]
    view.undecided++
    view.undecidedRows.push({ threadId: item.thread.id, subject: clip(item.thread.subject, 90), sender: last?.from.address ?? '', reason })
  }
  const sendable: Array<{ item: TriageThread; text: string }> = []
  for (const item of items) {
    const tr = await triageOf(item.thread.id)
    const v = informativeVerdict(item.messages, tr, [deps.account.address])
    if (!v.informative) { if (v.reason === 'not_reviewed') view.notReviewed = (view.notReviewed ?? 0) + 1
      else view.needAction++
      continue }
    view.informative++
    const text = tr ? render(item, deps, tr) : undefined
    if (!text) { undecide(item, t('notRead')); continue }
    sendable.push({ item, text })
  }
  const hints = folderHints(deps.folders, deps.all, deps.account)
  type Sendable = (typeof sendable)[number]
  const groups = new Map<string, FilingGroup>()
  const decisions = memoryRecordStore<Decision>()
  const spec: JudgeSpec<Sendable, z.infer<typeof EntrySchema>, Decision> = {
    id: (s) => s.item.thread.id,
    render: async (s) => ({ text: s.text }),
    system: FILING_SYSTEM_PROMPT,
    userMessage: (texts) => `The owner's folders:\n${hints}\n\nThreads:\n\n${texts.join('\n\n=====\n\n')}`,
    listKey: 'filing',
    entry: EntrySchema,
    entryId: (e) => e.threadId,
    toRecord: (e) => decide(e, deps.folders, (f) => folderExcluded(deps.account.excludedFolders, f)),
  }
  const place = async (b: Sendable): Promise<void> => {
    const d = (await decisions.get(b.item.thread.id))?.record
    const name = d?.folder?.name ?? d?.newName
    if (!d || !name) { undecide(b.item, d?.reason ?? t('noAnswerThis')); return }
    const key = `${d.folder ? 'f' : 'n'}:${name.toLowerCase()}`
    const g = groups.get(key) ?? { folder: name, ...(d.folder ? { folderId: d.folder.id } : {}), isNew: !d.folder, rows: [] }
    const last = b.item.messages[b.item.messages.length - 1]
    g.rows.push({ threadId: b.item.thread.id, subject: clip((b.item.thread as Thread).subject, 90), sender: last?.from.address ?? '', reason: d.reason })
    groups.set(key, g)
  }
  // Each batch is placed as it finishes, one after another, so the rows keep the order of their batch.
  let placing: Promise<void> = Promise.resolve()
  // Threads of a call that failed are asked once more, one call at a time, before they are reported as unanswered.
  const retry: Sendable[] = []
  let retrying = false
  const pass = (list: readonly Sendable[]) => judgeBatch(list, spec, {
    ask: (system, user) => deps.model(system, user),
    store: decisions,
    again: true,
    ...(deps.batchSize !== undefined ? { batchSize: deps.batchSize } : {}),
    ...(retrying ? { concurrency: 1 } : deps.concurrency !== undefined ? { concurrency: deps.concurrency } : {}),
    onBatch: (batch, p) => {
      if (batch.failed && !retrying) { retry.push(...batch.items); return }
      if (batch.answered.length === 0) view.failedCalls++
      placing = placing.then(async () => {
        for (const b of batch.items) {
          if (batch.failed) undecide(b.item, t('modelSilent'))
          else await place(b)
        }
        deps.onProgress?.(p.done, p.total)
      })
    },
  })
  let run = await pass(sendable)
  if (retry.length > 0) {
    retrying = true
    if (run.status === 'spend_cap') for (const b of retry) undecide(b.item, t('modelSilent'))
    else {
      await placing
      run = await pass(retry)
    }
  }
  await placing
  if (run.status === 'spend_cap') {
    view.failedCalls++
    const never = new Set(run.notAsked)
    for (const b of sendable) if (never.has(b.item.thread.id)) undecide(b.item, t('modelSilent'))
  }
  view.groups = [...groups.values()].sort((a, b) => Number(a.isNew) - Number(b.isNew) || b.rows.length - a.rows.length)
  return view
}

export function filingSummary(v: FilingView): string {
  if (v.note) return v.note
  const placed = v.groups.reduce((n, g) => n + g.rows.length, 0)
  const unreviewed = filingUnreviewedNote(v)
  return [t('lookedAt', { threads: v.threads, placed, informative: v.informative, needAction: v.needAction }), ...(unreviewed ? [unreviewed] : []), t('nothingMoved')].join(' ')
}

/** What is said when some conversations were left out because their review did not come back; empty when all were reviewed. */
export function filingUnreviewedNote(v: Pick<FilingView, 'notReviewed' | 'threads'>): string {
  const n = v.notReviewed ?? 0
  return n === 0 ? '' : t('unreviewed', { count: n, threads: v.threads })
}

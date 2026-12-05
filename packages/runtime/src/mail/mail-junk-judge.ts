// The junk judgement over a mailbox, for a design: Aielia's `classifyJunk` (learned signals, sender profiles, the model, then the guards that only
// ever lower a spam call, one question per sender) run over the threads of a mail source behind the privacy gate, with the answers kept in a
// `RecordStore` like any other judgement. The result has the shape of a judgement's (`JudgeResult`), so a design reads it the same way.
// Browser-safe, no node:* imports, no LLM client (the model is a `TextModel` the app gives).
import type { JudgeResult, RecordStore } from '../parts/judge-batch'
import type { TextModel } from '../parts/ask-model'
import { listAllItems } from './item-source'
import { classifyJunk, learnJunkSignals, type JunkSignals, type JunkStore, type JunkVerdict, type LearnJunkOptions } from './mail-junk'
import type { SenderKind } from './mail-senders'
import type { MailThreadItems } from './mail-judge'
import type { Message } from './model'
import type { TriageStore, TriageThread } from './mail-triage'

/** A kept verdict as a design's record has it: `basis` is a string there (the record field's type), the runtime writes one of the `JunkVerdict` bases. */
export type KeptJunkVerdict = Omit<JunkVerdict, 'basis'> & { basis: string }

export interface MailJunkOptions {
  ask: TextModel
  /** The kept verdicts. A record with `userOverridden: true` is a person's decision and is never changed. */
  store: RecordStore<KeptJunkVerdict>
  /** The instructions (default: `JUNK_SYSTEM_PROMPT`). */
  system?: string
  /** `'learned'` (default): counted from the mailbox's own messages (what sits in Junk, who the owner wrote to); or the signals themselves; or `'none'`. */
  signals?: 'learned' | 'none' | JunkSignals
  /** Thresholds of the learning. */
  learn?: LearnJunkOptions
  /** What kind of sender each address is, by lower-case address: a thread whose newest sender has a kind is decided without the model. */
  profiles?: RecordStore<{ kind: SenderKind; reason: string }>
  /** The review records: a thread with none, or one that needs a reply, is never called spam (the call becomes `unsure`). Absent: no reply guard. */
  replyGuard?: RecordStore<{ needsReply: boolean }>
  /** Reviews the threads the model called spam, once, so the reply guard has records for them (fills `replyGuard`). */
  review?: (threads: TriageThread[]) => Promise<void>
  /** Judge again what was already judged (a person's decisions still stay). */
  again?: boolean
  batchSize?: number
  concurrency?: number
  /** Newest messages of a thread shown (default 3) and characters of a body (default 1200). */
  messagesPerThread?: number
  maxBodyChars?: number
  now?: () => string
  /** Asked before each model call: true sends no further call. */
  shouldStop?: () => boolean
  signal?: AbortSignal
  maxPages?: number
}

const addr = (a: string): string => a.trim().toLowerCase()

/** Judge the threads of a mailbox for spam. Never throws for a model failure; mail the privacy gate withholds is not read, listed or sent. */
export async function classifyMailJunk(items: MailThreadItems, o: MailJunkOptions): Promise<JudgeResult<KeptJunkVerdict>> {
  const out: JudgeResult<KeptJunkVerdict> = { status: 'complete', written: [], settled: [], alreadyDone: [], skipped: [], unanswered: [], failed: [], notAsked: [], failedCalls: 0 }
  const source = items.mail
  const account = source.account
  if (!account.aieliaMayRead) return out
  const folders = await source.listFolders()
  const threads = await listAllItems(items, { ...(o.maxPages !== undefined ? { maxPages: o.maxPages } : {}) })
  const loaded: TriageThread[] = []
  for (const t of threads) {
    try {
      const read = await source.getThread(t.id)
      loaded.push({ thread: read.thread, messages: read.messages })
    } catch {
      out.skipped.push({ id: t.id, reason: 'not_found' })
    }
  }

  let signals: JunkSignals
  if (o.signals === undefined || o.signals === 'learned') {
    const all: Message[] = []
    for (const f of folders) {
      let pageToken: string | undefined
      do {
        const page = await source.listMessages(f.id, pageToken ? { pageToken } : {})
        all.push(...page.items)
        pageToken = page.nextPageToken
      } while (pageToken)
    }
    signals = learnJunkSignals(all, folders, [account.address], o.learn, { account })
  } else signals = o.signals === 'none' ? { junkSenders: [], junkDomains: [], correspondents: [] } : o.signals

  const junkStore: JunkStore = {
    get: async (id) => (await o.store.get(id))?.record as JunkVerdict | undefined,
    put: async (v) => o.store.put(v.threadId, v),
  }
  const triage: TriageStore | undefined = o.replyGuard
    ? {
        get: async (id) => {
          const r = await o.replyGuard!.get(id)
          return r ? ({ threadId: id, needsReply: r.record.needsReply } as never) : undefined
        },
        put: async () => undefined,
      }
    : undefined
  const profiles = new Map<string, { kind: SenderKind; reason: string }>()
  if (o.profiles) {
    const senders = new Set(loaded.flatMap((i) => i.messages.map((m) => addr(m.from.address))))
    for (const s of senders) {
      const r = await o.profiles.get(s)
      if (r) profiles.set(s, r.record)
    }
  }
  let stopped = false
  const model = async (system: string, user: string): Promise<string> => {
    if (o.shouldStop?.() || o.signal?.aborted) {
      stopped = true
      throw new Error('stopped')
    }
    return o.ask(system, user, o.signal ? { signal: o.signal } : undefined)
  }
  const before = new Map<string, string | undefined>()
  for (const i of loaded) before.set(i.thread.id, (await o.store.get(i.thread.id))?.record.judgedAt)
  const res = await classifyJunk(loaded, {
    account, folders, signals, model, store: junkStore, ...(triage ? { triage } : {}), ...(o.review ? { review: o.review } : {}),
    ...(o.profiles ? { profiles } : {}), skipJudged: !o.again, ...(o.system !== undefined ? { system: o.system } : {}),
    ...(o.now ? { now: o.now } : {}), ...(o.batchSize !== undefined ? { batchSize: o.batchSize } : {}), ...(o.concurrency !== undefined ? { concurrency: o.concurrency } : {}),
    ...(o.messagesPerThread !== undefined ? { messagesPerThread: o.messagesPerThread } : {}), ...(o.maxBodyChars !== undefined ? { maxBodyChars: o.maxBodyChars } : {}),
  })
  for (const v of res.written) {
    out.written.push({ id: v.threadId, record: v })
    if (v.basis !== 'model' && v.basis !== 'guard') out.settled.push(v.threadId)
  }
  for (const s of res.skipped) out.skipped.push({ id: s.threadId, reason: s.reason === 'user_overridden' ? 'pinned' : s.reason })
  out.unanswered.push(...res.unanswered)
  out.failedCalls = res.failedCalls
  if (!o.again) {
    const written = new Set(res.written.map((w) => w.threadId))
    const skipped = new Set(out.skipped.map((s) => s.id))
    for (const i of loaded) {
      const had = before.get(i.thread.id)
      if (had !== undefined && had >= i.thread.lastMessageAt && !written.has(i.thread.id) && !skipped.has(i.thread.id)) out.alreadyDone.push(i.thread.id)
    }
  }
  if (stopped) out.status = 'stopped'
  return out
}

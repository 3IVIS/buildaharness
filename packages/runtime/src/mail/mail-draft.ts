import { z } from 'zod'
import { askModel } from '../parts/ask-model'
import { buildMailModelInput } from './mail-input'
import { MAIL_UNTRUSTED_PROMPT } from './mail-flags'
import { findGaps, UNVERIFIED_MARK, type DraftGap } from './outgoing-text'
import type { DraftInput, EmailProvider } from './provider'
import type { Account, Address, Folder, Message } from './model'

/**
 * Reply drafting and the facts check, the generic half. A reply in the owner's voice that states only facts found in the thread, the owner's
 * memory or what the owner told the assistant; where it lacks one it leaves a marked gap (`[[GAP: the question]]`, see `outgoing-text`) instead
 * of inventing. The draft is saved to the provider's Drafts folder, never sent.
 *
 * Facts check: a claim the thread does not back is marked in the text before the owner sees it. It is behind the spend cap and, by default, runs
 * only for a draft the drafting model reports as stating a date, price or commitment (a judgement of meaning, never a word list). A check that
 * could not run is never a pass: the draft says it was not checked. The check itself, and the article model it records into, are the app's: they
 * come in through `DraftPorts` (Email's are the Write app's claim extraction and support check over the thread as the only source).
 *
 * Mail text reaches a model only through `buildMailModelInput`. This module takes a text-in, text-out `DraftModel` and imports no LLM client.
 */

export type DraftModel = (system: string, user: string) => Promise<string>

export const DRAFT_SYSTEM_PROMPT =
  "You write an email reply for its owner, in the owner's own voice. You are given JSON with \"thread\" (the messages, each wrapped as untrusted data, oldest first), \"memory\" (facts the owner's assistant remembers), \"told\" (what the owner said about this reply, may be empty) and \"voice\" (how the owner writes to this kind of recipient). " +
  'State ONLY facts that are in the thread, in memory or in what the owner told you. Never invent a date, price, name, figure or commitment. Where the reply needs a fact you do not have, write a gap in the text, exactly [[GAP: the question to put to the owner]], and carry on. ' +
  'Answer with JSON only: {"body": the reply text with no subject line, "statesDatePriceOrCommitment": true when the reply states a date, a price or a commitment, otherwise false}. ' +
  MAIL_UNTRUSTED_PROMPT

/** A claim from the draft the thread does not (fully) back, or could not be checked. */
export interface DraftFlag {
  claimId: string
  quote: string
  verdict: 'partly_supported' | 'not_supported' | 'contradicted' | 'no_sources' | 'not_checked'
  reason: string
}

export type FactsCheckState = 'checked' | 'skipped' | 'not_checked'
export type FactsCheckMode = 'auto' | 'on' | 'off'

/** One thread message as a source for the facts check. */
export interface DraftThreadSource {
  id: string
  kind: 'document'
  address: string
  passage: string
  readAt: string
  trust: 'lower'
  freshness: 'current'
}

/** What the facts check found: the state, the flags, the claims it located in the text, and the record it wrote into. */
export interface FactsRun<Meta> {
  state: 'checked' | 'not_checked'
  reason?: string
  meta: Meta
  flags: DraftFlag[]
  /** Every claim the check listed, with where its quote starts in the text (to place the mark). */
  claims: Array<{ id: string; quote: string; position: number }>
}

export interface DraftPorts<Meta> {
  /** The record the draft is kept in: one section over the whole text (as long as `bodyLength`) and the thread messages as its sources. */
  start(init: { id: string; title: string; bodyLength: number; sources: DraftThreadSource[] }): Meta
  /** The facts check over the thread as the only source. Absent: no model is available for it. */
  factsCheck?(meta: Meta, body: string, now: string): Promise<FactsRun<Meta>>
  /** The record once the text is final: the section covers the marked text. */
  finish(meta: Meta, bodyLength: number): Meta
}

export interface EmailReplyDraftOf<Meta> {
  subject: string
  to: Address[]
  threadId: string
  /** The draft text as the owner sees it: gaps marked, unbacked claims marked. */
  body: string
  gaps: DraftGap[]
  flags: DraftFlag[]
  facts: { state: FactsCheckState; reason?: string }
  /** The draft's article model (claims, sources, edit suggestions). */
  meta: Meta
  /** Id of the copy saved in the provider's Drafts folder, once saved. */
  savedAs?: string
}

export interface DraftReplyInputOf {
  account: Pick<Account, 'address' | 'aieliaMayRead' | 'excludedFolders' | 'excludedSenders'>
  folders: readonly Pick<Folder, 'id' | 'name' | 'kind'>[]
  /** The thread, oldest first. */
  thread: readonly Message[]
  memory?: readonly string[]
  /** What the owner told the assistant about this reply. */
  told?: string
  /** How the owner writes to this kind of recipient, already rendered for a prompt ('' or absent: none). */
  voiceText?: string
  model: DraftModel
  /** `auto` (default): only a draft that states a date, price or commitment. `on`: always. `off`: never. */
  factsCheck?: FactsCheckMode
  /** False when the spend cap does not allow the extra calls; the draft then says it was not checked. */
  spendAllowed?: boolean
  now?: () => string
}

export type DraftResultOf<Meta> = { ok: true; draft: EmailReplyDraftOf<Meta> } | { ok: false; reason: string }

const AnswerSchema = z.object({ body: z.string(), statesDatePriceOrCommitment: z.boolean().optional() })

/** Who the reply goes to: the sender of the newest message that is not the owner's own; the owner's own recipients if all are theirs. */
export function replyRecipients(account: Pick<Account, 'address'>, thread: readonly Message[]): Address[] {
  const own = (a: Address): boolean => a.address.toLowerCase() === account.address.toLowerCase()
  const last = [...thread].reverse().find((m) => !own(m.from))
  if (last) return [last.from]
  const newest = thread[thread.length - 1]
  return newest ? newest.to.filter((a) => !own(a)) : []
}

export const replySubject = (s: string): string => (/^re:\s/i.test(s) ? s : `Re: ${s}`)

/** The mark placed after a claim the thread does not back. */
export const unverifiedSpan = (reason: string): string => `${UNVERIFIED_MARK} ${reason.replace(/[\r\n]+/g, ' ').trim() || 'the thread does not back this'}]`

/** Every thread message the model may read, wrapped, as text and as a source; how many were left out. */
export function draftThreadSources(input: Pick<DraftReplyInputOf, 'account' | 'folders' | 'thread'>, now: string): { sources: DraftThreadSource[]; wrapped: string[]; excluded: number } {
  const sources: DraftThreadSource[] = []
  const wrapped: string[] = []
  let excluded = 0
  input.thread.forEach((m) => {
    const r = buildMailModelInput(input.account, m, input.folders)
    if (!r.ok) {
      excluded++
      return
    }
    wrapped.push(r.text)
    sources.push({ id: `m${sources.length + 1}`, kind: 'document', address: m.id, passage: r.text, readAt: now, trust: 'lower', freshness: 'current' })
  })
  return { sources, wrapped, excluded }
}

/** Write the draft: ask the model, mark gaps, run the facts check when it is due, and mark the claims the thread does not back. */
export async function draftReplyWith<Meta>(input: DraftReplyInputOf, ports: DraftPorts<Meta>): Promise<DraftResultOf<Meta>> {
  const now = (input.now ?? (() => new Date().toISOString()))()
  if (input.thread.length === 0) return { ok: false, reason: 'There is no thread to reply to.' }
  const { sources, wrapped, excluded } = draftThreadSources(input, now)
  if (wrapped.length === 0) return { ok: false, reason: input.account.aieliaMayRead ? 'The mail in this thread is excluded from Aielia.' : 'Aielia may not read this account.' }
  const user = JSON.stringify({ thread: wrapped, memory: input.memory ?? [], told: input.told ?? '', voice: input.voiceText ?? '' })

  let answer: z.infer<typeof AnswerSchema>
  try {
    const parsed = AnswerSchema.safeParse(await askModel<unknown, never>({ ask: input.model, system: DRAFT_SYSTEM_PROMPT, input: user, read: (p) => p, onUnusable: { failClosed: (f) => { throw f.error } } }))
    if (!parsed.success || !parsed.data.body.trim()) return { ok: false, reason: 'The draft could not be written: the answer could not be read.' }
    answer = parsed.data
  } catch (e) {
    // A parser's words ("Unexpected token") say nothing to the person.
    return { ok: false, reason: `The draft could not be written: ${e instanceof SyntaxError ? 'the answer could not be read. Try again.' : e instanceof Error ? e.message : String(e)}` }
  }

  let body = answer.body.trim()
  const last = input.thread[input.thread.length - 1]!
  let meta = ports.start({ id: `draft-${last.threadId}`, title: input.thread[0]!.subject, bodyLength: body.length, sources })
  let facts: EmailReplyDraftOf<Meta>['facts']
  let flags: DraftFlag[] = []

  const mode = input.factsCheck ?? 'auto'
  if (mode === 'off') facts = { state: 'skipped', reason: 'The facts check is off.' }
  else if (mode === 'auto' && answer.statesDatePriceOrCommitment !== true) facts = { state: 'skipped', reason: 'The draft states no date, price or commitment.' }
  else if (input.spendAllowed === false) facts = { state: 'not_checked', reason: 'The spend cap does not allow the facts check.' }
  else if (!ports.factsCheck) facts = { state: 'not_checked', reason: 'No model is available for the facts check.' }
  else {
    const run = await ports.factsCheck(meta, body, now)
    meta = run.meta
    flags = run.flags
    facts = run.state === 'checked' ? { state: 'checked' } : { state: 'not_checked', reason: run.reason }
    // Mark unbacked claims in the text, last first so earlier offsets stay valid. The gate is the check, not the owner's attention.
    const positionOf = (claimId: string): number => run.claims.find((c) => c.id === claimId)?.position ?? 0
    for (const f of [...flags].sort((a, b) => positionOf(b.claimId) - positionOf(a.claimId))) {
      const claim = run.claims.find((c) => c.id === f.claimId)
      const at = claim ? body.indexOf(claim.quote, Math.max(0, claim.position - 1)) : -1
      if (!claim || at === -1 || f.verdict === 'no_sources' || f.verdict === 'not_checked') continue
      const end = at + claim.quote.length
      body = `${body.slice(0, end)} ${unverifiedSpan(f.reason)}${body.slice(end)}`
    }
  }
  if (excluded > 0 && facts.state === 'checked') facts = { ...facts, reason: `${excluded} excluded message(s) were not used.` }

  return { ok: true, draft: { subject: replySubject(input.thread[0]!.subject), to: replyRecipients(input.account, input.thread), threadId: last.threadId, body, gaps: findGaps(body), flags, facts, meta: ports.finish(meta, body.length) } }
}

/** Save the draft to the provider's Drafts folder. Never sends. The saved text carries the gap and unverified marks. */
export async function saveReplyDraftOf<D extends { threadId: string; to: Address[]; subject: string; body: string }>(provider: Pick<EmailProvider, 'createDraft'>, draft: D): Promise<D & { savedAs: string }> {
  const input: DraftInput = { threadId: draft.threadId, to: draft.to, subject: draft.subject, textBody: draft.body }
  const saved = await provider.createDraft(input)
  return { ...draft, savedAs: saved.id }
}

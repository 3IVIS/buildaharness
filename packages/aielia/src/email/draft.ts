import { DRAFT_SYSTEM_PROMPT as shared_DRAFT_SYSTEM_PROMPT } from '../mail-contract.js'
/** The prompt text is the one in the mail contract; declared here so the spend-type scan sees it. */
export const DRAFT_SYSTEM_PROMPT = shared_DRAFT_SYSTEM_PROMPT
import { createArticleMeta, type ArticleMeta, type Source } from '../writer/article-model.js'
import { extractClaims } from '../writer/article-claims.js'
import { checkClaimSupport } from '../writer/article-support.js'
import { acceptSuggestion, proposeSuggestion, rejectSuggestion } from '../writer/article-suggestions.js'
import { draftReplyWith, findGaps, saveReplyDraftOf, type DraftFlag, type DraftReplyInputOf, type EmailReplyDraftOf } from '../mail-contract.js'
import { renderVoiceForPrompt, type RecipientKind, type VoiceProfile } from './voice.js'
import type { EmailProvider } from '../mail-contract.js'

/**
 * Reply drafting and the facts check (A6). The drafting itself, the marked gaps, the thread as source set and the marks for claims the thread
 * does not back live in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path and the part that is
 * bound to the Write app: the article model the draft is kept in, the writer's claim extraction and support check, and the suggestion edits.
 * The marks (`[[GAP:`, `]]`, `[unverified:`) are the one copy in the mail contract; the duplicate that used to live here is gone.
 */
export { GAP_OPEN, GAP_CLOSE, UNVERIFIED_MARK, findGaps } from '../mail-contract.js'
/** What a reply composer needs from an open draft (mail_draft: mail-reply-compose.ts). */
export { pendingSuggestions, suggestionPreview, stagedFromDraft, replyAllRecipients, forwardDraft } from '../mail-contract.js'
export type { DraftGap, DraftFlag, FactsCheckState, FactsCheckMode, DraftModel } from '../mail-contract.js'

type ClaimsClient = Parameters<typeof extractClaims>[1]

export type EmailReplyDraft = EmailReplyDraftOf<ArticleMeta> & {
  /** The draft's article model: claims, sources, and the edit suggestions the user accepts or rejects. `body` is its Markdown. */
  meta: ArticleMeta
}

export interface DraftReplyInput extends DraftReplyInputOf {
  voice?: VoiceProfile
  recipientKind?: RecipientKind
  /** The writer's model client, for the facts check. Without it the check does not run. */
  claimsClient?: ClaimsClient
  claimsModel?: string
}

export type DraftResult = { ok: true; draft: EmailReplyDraft } | { ok: false; reason: string }

export async function draftReply(input: DraftReplyInput): Promise<DraftResult> {
  const { voice, recipientKind, claimsClient, claimsModel, ...rest } = input
  let section: ArticleMeta['sections'][number] | undefined
  return draftReplyWith<ArticleMeta>(
    { ...rest, voiceText: voice ? renderVoiceForPrompt(voice, recipientKind ?? 'stranger') : (rest.voiceText ?? '') },
    {
      start: ({ id, title, bodyLength, sources }) => {
        section = { id: 's1', heading: '', level: 0, order: 0, span: { start: 0, end: bodyLength }, review: { state: 'clean' as const } }
        return { ...createArticleMeta(id, title), sections: [section], sources: sources as Source[] }
      },
      finish: (meta, length) => ({ ...meta, sections: [{ ...section!, span: { start: 0, end: length } }] }),
      ...(claimsClient
        ? {
            factsCheck: async (meta: ArticleMeta, body: string, now: string) => {
              const run = await runFactsCheck(claimsClient, claimsModel, meta, body, now)
              return { ...run, claims: run.meta.claims.map((c) => ({ id: c.id, quote: c.quote, position: c.position })) }
            },
          }
        : {}),
    },
  ) as Promise<DraftResult>
}

async function runFactsCheck(
  client: ClaimsClient,
  model: string | undefined,
  meta: ArticleMeta,
  body: string,
  now: string,
): Promise<{ state: 'checked' | 'not_checked'; reason?: string; meta: ArticleMeta; flags: DraftFlag[] }> {
  const extracted = await extractClaims({ markdown: body, sections: meta.sections, claims: [], now }, client, model)
  if (extracted.status !== 'extracted') return { state: 'not_checked', reason: 'The claims in the draft could not be listed.', meta, flags: [] }
  const sectionId = meta.sections[0]!.id
  const claims = extracted.claims.map((c) => ({ ...c, sectionId, author: 'model' as const }))
  // The thread is the only source: every factual claim is linked to every thread message.
  const links = claims.flatMap((c) =>
    meta.sources.map((s) => ({ id: `l-${c.id}-${s.id}`, from: { type: 'claim' as const, id: c.id }, to: { type: 'source' as const, id: s.id }, kind: 'supported_by', origin: 'drawn' as const, at: now })),
  )
  let next: ArticleMeta = { ...meta, claims, links }
  const flags: DraftFlag[] = []
  let failed: string | undefined
  for (const c of claims.filter((x) => x.kind === 'factual')) {
    const r = await checkClaimSupport({ meta: next, markdown: body, claimId: c.id, modelName: model ?? 'default', now }, client, model)
    if (r.status === 'checked') {
      next = r.meta
      if (r.verdict !== 'supported') flags.push({ claimId: c.id, quote: c.quote, verdict: r.verdict, reason: r.reason })
    } else if (r.status === 'no_sources') flags.push({ claimId: c.id, quote: c.quote, verdict: 'no_sources', reason: 'No thread message to check against.' })
    else {
      failed = r.reason
      flags.push({ claimId: c.id, quote: c.quote, verdict: 'not_checked', reason: r.reason })
    }
  }
  return { state: failed ? 'not_checked' : 'checked', ...(failed ? { reason: failed } : {}), meta: next, flags }
}

/** Save the draft to the provider's Drafts folder. Never sends. The saved text carries the gap and unverified marks. */
export async function saveReplyDraft(provider: EmailProvider, draft: EmailReplyDraft, now?: () => string): Promise<EmailReplyDraft> {
  void now
  return saveReplyDraftOf(provider, draft)
}

/** An edit to the draft, proposed as a suggestion: nothing changes until the user accepts it. */
export function suggestDraftEdit(draft: EmailReplyDraft, edit: { quote: string; replacement: string; reason: string; by?: 'assistant' | 'writer'; now?: string }): { ok: true; draft: EmailReplyDraft } | { ok: false; reason: string } {
  const r = proposeSuggestion(draft.meta, draft.body, { quote: edit.quote, replacement: edit.replacement, reason: edit.reason, by: edit.by ?? 'assistant', now: edit.now ?? new Date().toISOString() })
  return r.ok ? { ok: true, draft: { ...draft, meta: r.meta } } : r
}

export function acceptDraftEdit(draft: EmailReplyDraft, id: string, edited?: string): { ok: true; draft: EmailReplyDraft } | { ok: false; reason: string } {
  const r = acceptSuggestion(draft.meta, draft.body, id, edited)
  return r.ok ? { ok: true, draft: { ...draft, body: r.markdown, gaps: findGaps(r.markdown), meta: r.meta, savedAs: undefined } } : r
}

export function rejectDraftEdit(draft: EmailReplyDraft, id: string): { ok: true; draft: EmailReplyDraft } | { ok: false; reason: string } {
  const r = rejectSuggestion(draft.meta, id)
  return r.ok ? { ok: true, draft: { ...draft, meta: r.meta } } : { ok: false, reason: (r as { reason: string }).reason }
}

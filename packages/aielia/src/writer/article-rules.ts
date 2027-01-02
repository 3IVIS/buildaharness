import { claimReadiness, confirmLinkRule, effectiveClaimStatus, findDanglingReferences, freezeDeep, removeLinkRule, reviewTransition, type LinkRule, type ReviewRule } from '@buildaharness/runtime'
import { messages } from '@buildaharness/runtime/i18n'
import type { ArticleMeta, Claim, Link, Section, Source, SourceStatus } from './article-model.js'

/**
 * The rules the article model must always keep (plans/aielia_write_article_model_plan.html, section 9), as pure functions.
 * Each returns a new value or a refusal with a reason; none mutates its input, and none deletes silently.
 */

export type Actor = 'writer' | 'resolver' | 'assistant' | 'editor'
export type Refusal = { ok: false; reason: string }

// ---------------------------------------------------------------- claims

/**
 * What a claim's source status may be shown as. A check only counts if it ran on the claim's current text against the
 * current stored passages; otherwise the verdict is not shown as supported (not_checked), or stale when a source changed.
 */
export function effectiveSourceStatus(claim: Claim, sources: readonly Source[]): SourceStatus {
  return effectiveClaimStatus(claim, sources)
}

/** Changing a claim's text resets its check result. */
export function editClaimText(claim: Claim, quote: string, by: 'model' | 'writer', now: string): Claim {
  if (quote === claim.quote) return claim
  const author = claim.author === by ? claim.author : 'mixed'
  const sourceStatus: SourceStatus = claim.sourceStatus === 'none' ? 'none' : 'not_checked'
  return { ...claim, quote, author, authorAt: now, sourceStatus, check: undefined }
}

// ---------------------------------------------------------------- review state

const english = {
  flagNotAllowed: 'Only the resolver or the writer can mark a section as needing review.',
  clearNotAllowed: 'Only the writer can mark a section clean.',
  leaveFlagged: 'Only the writer can clear needs review.',
  noSection: 'No section {id}.',
  noLink: 'No link {id}.',
  protectedLink: 'Confirmed and hand-drawn links can only be removed by the writer; the assistant can propose the change.',
  notOwner: 'Only the writer can confirm a link.',
}
const t = messages('aielia.article-rules', english)

const REVIEW_RULE: ReviewRule<Section['review']['state']> = {
  flagged: 'needs_review',
  cleared: 'clean',
  flaggers: ['resolver'],
  owner: 'writer',
  messages: {
    get flagNotAllowed() { return t('flagNotAllowed') },
    get clearNotAllowed() { return t('clearNotAllowed') },
    get leaveFlaggedNotAllowed() { return t('leaveFlagged') },
  },
}

/** The resolver may mark a section needs review; it cannot mark it clean. Only the writer clears it. */
export function setSectionReview(meta: ArticleMeta, sectionId: string, state: Section['review']['state'], reason: string | undefined, by: Actor, now: string): { ok: true; meta: ArticleMeta } | Refusal {
  const section = meta.sections.find((s) => s.id === sectionId)
  if (!section) return { ok: false, reason: t('noSection', { id: sectionId }) }
  const allowed = reviewTransition(section.review.state, state, by, REVIEW_RULE)
  if (!allowed.ok) return allowed
  const sections = meta.sections.map((s) => (s.id === sectionId ? { ...s, review: { state, reason, setBy: by === 'assistant' ? ('editor' as const) : (by as 'resolver' | 'writer' | 'editor'), at: now } } : s))
  return { ok: true, meta: { ...meta, sections } }
}

// ---------------------------------------------------------------- links

const LINK_RULE: LinkRule = {
  protectedOrigins: ['confirmed', 'drawn'] satisfies Link['origin'][],
  messages: {
    missing: (id) => t('noLink', { id }),
    get protectedLink() { return t('protectedLink') },
    get notOwner() { return t('notOwner') },
  },
}

/** Confirmed and hand-drawn links are never changed or removed by the assistant; it can only propose a change. */
export function removeLink(meta: ArticleMeta, linkId: string, by: Actor): { ok: true; meta: ArticleMeta } | Refusal {
  return removeLinkRule(meta, linkId, by === 'writer', LINK_RULE)
}

export function confirmLink(meta: ArticleMeta, linkId: string, by: Actor): { ok: true; meta: ArticleMeta } | Refusal {
  return confirmLinkRule(meta, linkId, by === 'writer', { ...LINK_RULE, confirmedOrigin: 'confirmed' satisfies Link['origin'] })
}

// ---------------------------------------------------------------- integrity

export interface Problem {
  where: string
  message: string
}

/** Every id referenced by a link, comment, claim or suggestion must exist. Broken records are reported and kept, never deleted. */
export function checkIntegrity(meta: ArticleMeta): Problem[] {
  const known = {
    section: new Set(meta.sections.map((s) => s.id)),
    claim: new Set(meta.claims.map((c) => c.id)),
    source: new Set(meta.sources.map((s) => s.id)),
    comment: new Set(meta.comments.map((c) => c.id)),
    suggestion: new Set(meta.suggestions.map((s) => s.id)),
  }
  return findDanglingReferences(
    [
      ...meta.links.map((l) => ({ where: `link ${l.id}`, refs: [l.from, l.to].map((end) => ({ type: end.type, id: end.id, lead: 'refers to a' })) })),
      ...meta.claims.map((c) => ({ where: `claim ${c.id}`, refs: [{ type: 'section', id: c.sectionId, lead: 'refers to a' }] })),
      ...meta.comments.map((c) => ({
        where: `comment ${c.id}`,
        refs: [
          ...(c.anchor ? [{ type: c.anchor.type, id: c.anchor.id, lead: 'is anchored to a' }] : []),
          ...(c.suggestionId ? [{ type: 'suggestion', id: c.suggestionId, lead: 'refers to a' }] : []),
          ...c.conflictsWith.map((other) => ({ type: 'comment', id: other, lead: 'conflicts with a' })),
        ],
      })),
      ...meta.sections.map((s) => ({ where: `section ${s.id}`, refs: s.parentId ? [{ type: 'section', id: s.parentId, lead: 'has a', noun: 'parent' }] : [] })),
    ],
    known,
  )
}

// ---------------------------------------------------------------- readiness and snapshots

export interface Readiness {
  unsourcedFactualClaims: number
  staleOrUnsupportedClaims: number
  openComments: number
  sectionsNeedingReview: number
}

/** Computed, never stored by hand (D3: warn only). Publishing is allowed regardless; a snapshot records these counts. */
export function computeReadiness(meta: ArticleMeta): Readiness {
  const claims = claimReadiness(meta.claims, meta.sources)
  return {
    unsourcedFactualClaims: claims.unsourced,
    staleOrUnsupportedClaims: claims.doubtful,
    openComments: meta.comments.filter((c) => c.state === 'open').length,
    sectionsNeedingReview: meta.sections.filter((s) => s.review.state === 'needs_review').length,
  }
}

export interface Snapshot {
  readonly kind: 'published' | 'checkpoint'
  readonly label?: string
  readonly at: string
  readonly markdown: string
  readonly meta: ArticleMeta
  readonly readiness: Readiness
}

/** A snapshot is a frozen deep copy: later edits to the working article cannot change it. */
export function createSnapshot(kind: Snapshot['kind'], markdown: string, meta: ArticleMeta, now: string, label?: string): Snapshot {
  const copy = JSON.parse(JSON.stringify(meta)) as ArticleMeta
  return freezeDeep({ kind, label, at: now, markdown, meta: copy, readiness: computeReadiness(copy) })
}

/** Restoring creates a new working version from the snapshot; the snapshot itself and the history are untouched. */
export function restoreSnapshot(snapshot: Snapshot): { markdown: string; meta: ArticleMeta } {
  return { markdown: snapshot.markdown, meta: JSON.parse(JSON.stringify(snapshot.meta)) as ArticleMeta }
}

import { z } from 'zod'
import { defineFormat } from '@buildaharness/runtime'
import { commentIdOf, correctionIdOf, WriterCommentSchema, WriterCorrectionSchema } from './writer-chat-state.js'

/**
 * The article model (plans/aielia_write_article_model_plan.html, sections 2-5): everything about an article that is not
 * its text. It is the content of `article.meta.json`; the text stays ordinary Markdown in `article.md`.
 * Pure data, no node:* / DOM imports: the browser bundles it.
 */

export const ARTICLE_META_VERSION = 1

export const ReviewStateSchema = z.enum(['clean', 'needs_review', 'being_revised', 'held'])
export type ReviewState = z.infer<typeof ReviewStateSchema>

export const SectionSchema = z.object({
  id: z.string(),
  heading: z.string(),
  level: z.number().int().min(0).max(6),
  order: z.number().int(),
  parentId: z.string().optional(),
  /** What this section is for, in a line (used by the outline). */
  purpose: z.string().optional(),
  /** Character offsets into article.md: [start, end). */
  span: z.object({ start: z.number().int(), end: z.number().int() }),
  review: z.object({
    state: ReviewStateSchema,
    reason: z.string().optional(),
    setBy: z.enum(['resolver', 'writer', 'editor']).optional(),
    at: z.string().optional(),
  }),
})
export type Section = z.infer<typeof SectionSchema>

export const SourceStatusSchema = z.enum(['none', 'attached', 'supported', 'partly_supported', 'not_supported', 'contradicted', 'stale', 'not_checked'])
export type SourceStatus = z.infer<typeof SourceStatusSchema>

export const ClaimSchema = z.object({
  id: z.string(),
  sectionId: z.string(),
  /** The text the claim came from, quoted, so it can be found again after edits. */
  quote: z.string(),
  /** Approximate offset of the quote in article.md. */
  position: z.number().int(),
  /** `opinion` and `framing` are statements the writer marked as not needing a source. */
  kind: z.enum(['factual', 'opinion', 'framing']),
  author: z.enum(['model', 'writer', 'mixed']),
  authorAt: z.string(),
  /** A confirmed claim is matched first on re-extraction and never dropped silently. */
  confirmed: z.boolean(),
  /** What the last check said. Whether it still counts is decided by `effectiveSourceStatus`, never by this field alone. */
  sourceStatus: SourceStatusSchema,
  check: z
    .object({
      ranAt: z.string(),
      model: z.string(),
      reason: z.string(),
      /** The claim text and the source fingerprints the check ran against. */
      claimText: z.string(),
      sourceFingerprints: z.record(z.string(), z.string()),
    })
    .optional(),
  /** Set when re-anchoring was unsure: "moved or changed, check". */
  needsRecheck: z.boolean().optional(),
  /** The last time a source was looked for and not found, kept so the page can say so. It only counts while `claimText` is still the claim's text. */
  lookup: z
    .object({
      at: z.string(),
      claimText: z.string(),
      outcome: z.enum(['no_results', 'none_supported', 'unavailable']),
      /** Addresses of the pages read and found not to back the claim. */
      tried: z.array(z.string()),
    })
    .optional(),
})
export type Claim = z.infer<typeof ClaimSchema>

export const SourceSchema = z.object({
  id: z.string(),
  kind: z.enum(['web', 'code', 'document', 'upload', 'say_so']),
  address: z.string().optional(),
  /** The passage as read. Source text is data, never instructions. */
  passage: z.string().optional(),
  readAt: z.string().optional(),
  fingerprint: z.string().optional(),
  trust: z.enum(['normal', 'lower']),
  freshness: z.enum(['unchecked', 'current', 'changed', 'unreachable']),
  note: z.string().optional(),
  /** New text read from the address that differs from `passage`. Held until the writer accepts it; checks keep using `passage`. */
  fetchedPassage: z.string().optional(),
  /** For a code or text file: only these lines (1-based, inclusive) are kept as the passage. */
  lines: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional(),
})
export type Source = z.infer<typeof SourceSchema>

export const LinkEndSchema = z.object({ type: z.enum(['section', 'claim', 'source', 'comment']), id: z.string() })
export const LinkSchema = z.object({
  id: z.string(),
  from: LinkEndSchema,
  to: LinkEndSchema,
  /** A recorded value, not a fixed set: the kinds are expected to grow. Starting kinds: rests_on, supported_by, repeats, about. */
  kind: z.string(),
  origin: z.enum(['proposed', 'confirmed', 'drawn']),
  confidence: z.number().min(0).max(1).optional(),
  reason: z.string().optional(),
  at: z.string(),
})
export type Link = z.infer<typeof LinkSchema>

export const SuggestionSchema = z.object({
  id: z.string(),
  span: z.object({ start: z.number().int(), end: z.number().int(), quote: z.string() }),
  replacement: z.string(),
  reason: z.string(),
  proposedBy: z.enum(['assistant', 'writer']),
  /** The model that proposed it, when the assistant did. */
  model: z.string().optional(),
  /** Ideas that this suggestion writes into the text; they are marked used when it is accepted. */
  ideaIds: z.array(z.string()).optional(),
  /** Reviewer comments this suggestion was written to address; they are marked addressed when it is accepted. */
  commentIds: z.array(z.string()).optional(),
  /** Sections this suggestion brings in line; their review mark is cleared when it is accepted. */
  sectionIds: z.array(z.string()).optional(),
  state: z.enum(['pending', 'accepted', 'rejected', 'edited_accepted', 'stale']),
  createdAt: z.string(),
})
export type Suggestion = z.infer<typeof SuggestionSchema>

/** The reusable brief for one article: who it is for and what it should do. Every field is optional text the writer fills in. */
export const BriefSchema = z.object({
  audience: z.string().optional(),
  purpose: z.string().optional(),
  tone: z.string().optional(),
  length: z.string().optional(),
  notes: z.string().optional(),
})
export type Brief = z.infer<typeof BriefSchema>

/** A writing profile (brand voice and terminology). A copy lives in each article that uses it, so an export is self-contained. */
export const StyleProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  voice: z.string().default(''),
  /** Words the writer wants used, and the words they replace. */
  terms: z.array(z.object({ use: z.string(), instead: z.string().optional() })).default([]),
})
export type StyleProfile = z.infer<typeof StyleProfileSchema>

export const IdeaSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** Who added it. When the assistant did, `model` says which model. */
  origin: z.enum(['writer', 'assistant']),
  model: z.string().optional(),
  /** The section it is meant for, if the writer or the assistant said so. */
  sectionId: z.string().optional(),
  /** open: not in the text yet. used: written into the article. dropped: set aside. */
  state: z.enum(['open', 'used', 'dropped']),
  usedIn: z.string().optional(),
  createdAt: z.string(),
})
export type Idea = z.infer<typeof IdeaSchema>

export const ArticleMetaSchema = z.object({
  formatVersion: z.number().int(),
  id: z.string(),
  title: z.string(),
  /** The short name the writer files the article under (shown in the page header). Separate from the title, which is the first heading of the text. */
  name: z.string().optional(),
  status: z.enum(['drafting', 'ready', 'published']),
  sections: z.array(SectionSchema),
  claims: z.array(ClaimSchema),
  sources: z.array(SourceSchema),
  links: z.array(LinkSchema),
  comments: z.array(WriterCommentSchema),
  /** Corrections the writer gave in chat (author's say-so). */
  corrections: z.array(WriterCorrectionSchema),
  suggestions: z.array(SuggestionSchema),
  /** Ideas: material the writer or the assistant collected, to be written into the article. */
  ideas: z.array(IdeaSchema).default([]),
  /** The writer's free notes for this article: one block of text to click into and edit. */
  scratchpad: z.string().optional(),
  /** The brief and the writing profile the assistant follows when it proposes text. */
  brief: BriefSchema.optional(),
  style: StyleProfileSchema.optional(),
})
export type ArticleMeta = z.infer<typeof ArticleMetaSchema>

export function createArticleMeta(id: string, title: string): ArticleMeta {
  return { formatVersion: ARTICLE_META_VERSION, id, title, status: 'drafting', sections: [], claims: [], sources: [], links: [], comments: [], corrections: [], suggestions: [], ideas: [] }
}

/**
 * Gives a stored comment id of the old form (`wc3`, which repeated from article to article) the form that names its article (`wc3@<article id>`),
 * and follows every reference to it. Pure and safe to run again: an id already in the new form is left as it is.
 */
export function migrateCommentIds(meta: ArticleMeta): ArticleMeta {
  const renamed = new Map<string, string>()
  for (const c of meta.comments) if (/^wc\d+$/.test(c.id)) renamed.set(c.id, commentIdOf(meta.id, Number(c.id.slice(2))))
  // A new id that is already taken (cannot happen with ids made by the app) keeps the old one rather than merging two comments.
  const taken = new Set(meta.comments.map((c) => c.id))
  for (const [from, to] of [...renamed]) if (taken.has(to)) renamed.delete(from)
  if (renamed.size === 0) return meta
  const to = (id: string): string => renamed.get(id) ?? id
  return {
    ...meta,
    comments: meta.comments.map((c) => ({ ...c, id: to(c.id), conflictsWith: c.conflictsWith.map(to) })),
    suggestions: meta.suggestions.map((s) => (s.commentIds ? { ...s, commentIds: s.commentIds.map(to) } : s)),
  }
}

/** Gives a stored correction id of the old form (`wx2`) the form that names its article (`wx2@<article id>`). Pure and safe to run again. */
export function migrateCorrectionIds(meta: ArticleMeta): ArticleMeta {
  const taken = new Set(meta.corrections.map((c) => c.id))
  let changed = false
  const corrections = meta.corrections.map((c) => {
    if (!/^wx\d+$/.test(c.id)) return c
    const id = correctionIdOf(meta.id, Number(c.id.slice(2)))
    if (taken.has(id)) return c
    taken.add(id); changed = true
    return { ...c, id }
  })
  return changed ? { ...meta, corrections } : meta
}

export type LoadResult = { ok: true; meta: ArticleMeta } | { ok: false; reason: string }

/**
 * The stored form of `article.meta.json` on the shared `parts.versioned_format` (share: the version check, the refusal of a newer one and the
 * idempotent repairs are mechanical; keep: the schema and the two id migrations are the article's own). The version stays 1: the two id
 * migrations are repairs inside version 1 (`settle`), run after the check as they always were. Fields the schema does not know are dropped,
 * as before (`keepUnknown: false`), and a file of an older version is read as it is (`olderWithoutStep`), so no stored byte changes.
 */
const articleMetaFormat = defineFormat<ArticleMeta>({
  name: 'metadata file',
  current: ARTICLE_META_VERSION,
  schema: ArticleMetaSchema,
  settle: [migrateCommentIds, migrateCorrectionIds],
  keepUnknown: false,
  olderWithoutStep: 'accept',
})

/** Loads a metadata file's JSON. Refuses what it cannot read completely, with a message; never loads partially. */
export function parseArticleMeta(raw: unknown): LoadResult {
  const read = articleMetaFormat.read(raw)
  return read.ok ? { ok: true, meta: read.value } : { ok: false, reason: read.reason }
}

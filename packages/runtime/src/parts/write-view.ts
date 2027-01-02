// The Write screens' view logic, with no DOM: the fingerprint of a text, the usage and tool-step lines, the failure line, the saved section under the cursor, the
// claim status wording, how a source and a version are named, sources grouped by file with the claims they back, the lines of a code source, and the comments
// written as free text. Structural types, so the app's own article records go in as they are.
import { SPEND_CAP_ADVICE } from '../spend'
import { saysWhatToDo } from '../model-error'
import { storageProblem } from '../storage-problem'
import { outlineOf } from './markdown-outline'
import { messages } from '../i18n'

const english = {
  nothingSaved: 'Nothing saved yet',
  firstVersion: 'First version',
  noTextChanges: 'No text changes',
  linesChanged: '+{added} −{removed} lines',
  yourWord: 'Your word',
}
const t = messages('runtime.write-view', english)

/** The source fields these views read (an app's `Source` satisfies it). */
export interface SourceView {
  id: string
  kind: 'web' | 'code' | 'document' | 'upload' | 'say_so'
  freshness: 'unchecked' | 'current' | 'changed' | 'unreachable'
  address?: string
  passage?: string
  note?: string
  lines?: { from: number; to: number }
}

export interface ClaimView {
  id: string
  position: number
  quote: string
}

export interface LinkView {
  id: string
  kind: string
  from: { type: string; id: string }
  to: { type: string; id: string }
}

export interface SourceMapping<S extends SourceView = SourceView, C extends ClaimView = ClaimView, L extends LinkView = LinkView> {
  link: L
  claim: C
  source: S
}

export interface SourceGroup<S extends SourceView = SourceView, C extends ClaimView = ClaimView, L extends LinkView = LinkView> {
  key: string
  /** The shared address, when the sources are parts of one file or page. */
  address?: string
  sources: S[]
  mappings: SourceMapping<S, C, L>[]
  /** How many different claims the file backs. */
  claimCount: number
}

/** A fingerprint of a text, to tell later whether it has changed (not for security). */
export const textFingerprint = (text: string): string => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return `${text.length}:${h}` }

/** What one request used, for the small line after its last message. */
export const usageText = (ms: number, d: { usd: number; inputTokens: number; outputTokens: number; calls: number; cachedTokens?: number; estimatedInputTokens?: number }): string => {
  const time = ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`
  if (d.calls === 0) return `no model call · ${time}`
  const total = d.inputTokens + d.outputTokens
  return `${d.estimatedInputTokens ? '~' : ''}${total.toLocaleString('en-US')} tokens (${d.estimatedInputTokens ? '~' : ''}${d.inputTokens.toLocaleString('en-US')} in${d.cachedTokens !== undefined && !d.estimatedInputTokens && d.inputTokens > 0 ? ` (${Math.round((100 * d.cachedTokens) / d.inputTokens)}% cached)` : ''}, ${d.outputTokens.toLocaleString('en-US')} out) · ${d.calls} call${d.calls === 1 ? '' : 's'} · ${time} · $${d.usd < 0.01 ? d.usd.toFixed(4) : d.usd.toFixed(2)}`
}
/** One lookup the repository search makes, in words. */
export const stepText = (step: { tool: string; input: Record<string, unknown> }): string => {
  const arg = (k: string): string => (typeof step.input[k] === 'string' ? (step.input[k] as string) : '')
  const what = step.tool === 'search' ? `searching for “${arg('pattern') || arg('query')}”` : step.tool === 'read' ? `reading ${arg('path') || arg('file')}` : step.tool === 'list' ? 'listing files' : `using ${step.tool}`
  return what
}
/** What the chat says when a model call fails: the reason, and what to try (`hint`, the app's own advice for its backend). Never an empty answer. */
export const failureTextWith = (hint: (backend: string | undefined) => string, what: string, err: unknown, backend?: string): string => {
  const stored = storageProblem(err)
  if (stored) return `${what}: ${stored}`
  const said = err instanceof Error ? err.message : String(err)
  // The hint says where to look, so a refusal's own "Check it in Settings" is not said a second time.
  return backend === 'sample' || said.includes(SPEND_CAP_ADVICE) || saysWhatToDo(said) ? `${what}: ${said.replace(/[.\s]+$/, '')}.` : `${what}: ${said.replace(' Check it in Settings.', '')}${/[.!?]$/.test(said) ? '' : '.'} ${hint(backend)}`
}

export const CLAIM_STATUS_LABEL: Record<string, string> = {
  none: 'no source',
  attached: 'source attached, not checked',
  supported: 'supported',
  partly_supported: 'partly supported',
  not_supported: 'not supported',
  contradicted: 'contradicted',
  stale: 'stale: the text or a source changed',
  not_checked: 'not checked',
}

/** The checker's one line of why, when the claim's shown status is a verdict that still applies; a stale or unchecked claim has none. */
export function claimWhy(claim: { check?: { reason?: string } }, shownStatus: string): string | undefined {
  return ['supported', 'partly_supported', 'not_supported', 'contradicted'].includes(shownStatus) ? claim.check?.reason?.trim() || undefined : undefined
}

export const NOTE_STATUS_LABEL: Record<string, string> = {
  none: 'no source',
  attached: 'attached, not checked',
  supported: 'supported',
  partly_supported: 'partly supported',
  not_supported: 'not supported',
  contradicted: 'contradicted',
  stale: 'stale',
  not_checked: 'not checked',
}

/** The saved section that holds the cursor, found through the headings of the text as it is now (so it is right while typing). */
export function sectionUnderCursor<S extends { heading: string; level: number }>(sections: S[], markdown: string, selection: { start: number } | null): S | undefined {
  if (!selection) return undefined
  const heading = outlineOf(markdown).filter((e) => e.start <= selection.start).at(-1)
  return heading ? sections.find((x) => x.heading === heading.heading && x.level === heading.level) : sections.find((x) => x.level === 0)
}

/** How much a version changed, in one short phrase: the lines added and removed, nothing about which sections or claims. */
export function describeVersionChange(change: { first?: boolean; added: number; removed: number } | undefined): string {
  if (!change) return t('nothingSaved')
  if (change.first) return t('firstVersion')
  return change.added === 0 && change.removed === 0 ? t('noTextChanges') : t('linesChanged', { added: change.added, removed: change.removed })
}

export const clipWithEllipsis = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}…` : t)
export const SOURCE_KIND_LABEL: Record<SourceView['kind'], string> = { web: 'web page', code: 'code', document: 'document', upload: 'passage', say_so: 'your word' }
export const SOURCE_FRESHNESS_LABEL: Record<SourceView['freshness'], string> = { unchecked: 'not read yet', current: 'current', changed: 'changed', unreachable: 'could not be reached' }

export const sourceName = (s: SourceView): string => (s.kind === 'say_so' ? t('yourWord') : s.address ?? (s.passage ? clipWithEllipsis(s.passage.trim().replace(/\s+/g, ' '), 60) : SOURCE_KIND_LABEL[s.kind]))

/** An address split into its last segment (the name) and what comes before it (the path, shown only as far as there is room). */
export function splitAddress(address: string): { name: string; dir: string } {
  const bare = address.replace(/[?#].*$/, '').replace(/\/+$/, '')
  const scheme = bare.indexOf('://')
  const i = bare.lastIndexOf('/')
  // A bare domain: the slashes belong to the scheme, not to a path, so the domain alone is the name.
  if (scheme !== -1 && i === scheme + 2) return { name: bare.slice(i + 1) || address, dir: '' }
  const name = i === -1 || i === bare.length - 1 ? bare : bare.slice(i + 1)
  return { name: name || address, dir: i > 0 ? bare.slice(0, i + 1) : '' }
}

/** Sources of one file (or page) are one group; a source without an address is its own group. */
export function groupSources<S extends SourceView, C extends ClaimView, L extends LinkView>(meta: { sources: S[]; links: L[]; claims: C[] }): SourceGroup<S, C, L>[] {
  const groups = new Map<string, SourceGroup<S, C, L>>()
  for (const source of meta.sources) {
    const key = source.kind !== 'say_so' && source.address !== undefined ? `a:${source.address}` : `s:${source.id}`
    const g = groups.get(key) ?? { key, address: key.startsWith('a:') ? source.address : undefined, sources: [], mappings: [], claimCount: 0 }
    g.sources.push(source)
    for (const link of meta.links) {
      if (link.kind !== 'supported_by' || link.from.type !== 'claim' || link.to.type !== 'source' || link.to.id !== source.id) continue
      const claim = meta.claims.find((c) => c.id === link.from.id)
      if (claim) g.mappings.push({ link, claim, source })
    }
    groups.set(key, g)
  }
  for (const g of groups.values()) {
    g.mappings.sort((a, b) => a.claim.position - b.claim.position)
    g.claimCount = new Set(g.mappings.map((m) => m.claim.id)).size
  }
  return [...groups.values()]
}

/** The first `(lines a-b)` in a note, scanned by hand. */
function linesNote(note: string): { from: number; to: number } | undefined {
  const digits = (t: string): boolean => t.length > 0 && [...t].every((c) => c >= '0' && c <= '9')
  for (let at = note.indexOf('(lines '); at >= 0; at = note.indexOf('(lines ', at + 1)) {
    const close = note.indexOf(')', at)
    if (close < 0) return undefined
    const [a, b, ...rest] = note.slice(at + 7, close).split('-')
    if (rest.length === 0 && b !== undefined && digits(a) && digits(b)) return { from: Number(a), to: Number(b) }
  }
  return undefined
}

/** The lines of a code source that back a claim. A passage found by search carries a few lines of context each side; the context is cut away when the note says where the lines are. */
export function codeLinesOf(s: SourceView): { from?: number; to?: number; text: string } {
  const passage = (s.passage ?? '').replace(/\s+$/, '')
  if (s.lines) return { from: s.lines.from, to: s.lines.to, text: passage }
  const range = linesNote(s.note ?? '')
  if (!range || !passage) return { text: passage }
  const { from, to } = range
  const lines = passage.split('\n')
  const offset = from - Math.max(1, from - 3)
  const cut = lines.slice(offset, offset + (to - from + 1)).join('\n')
  return { from, to, text: cut.trim() ? cut : passage }
}

export interface CommentChanges {
  edit: { id: string; text: string }[]
  add: string[]
  remove: string[]
}

/** The comments as free text: one per paragraph, separated by a blank line. */
export const commentsToText = (texts: string[]): string => texts.join('\n\n')

/** What changed between the open comments and the text the writer left: paragraphs pair up with the comments in order. */
export function commentChanges(open: { id: string; text: string }[], value: string): CommentChanges {
  const paragraphs = value.split(/\n[ \t]*\n/).map((t) => t.trim()).filter(Boolean)
  const edit: CommentChanges['edit'] = []
  for (let i = 0; i < Math.min(open.length, paragraphs.length); i++) if (open[i].text.trim() !== paragraphs[i]) edit.push({ id: open[i].id, text: paragraphs[i] })
  return { edit, add: paragraphs.slice(open.length), remove: open.slice(paragraphs.length).map((c) => c.id) }
}

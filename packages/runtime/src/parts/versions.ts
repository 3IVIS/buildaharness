/**
 * Saved versions of a text (snapshots) and what changed between them. Generic over the snapshot: the app says what one holds.
 * Pure: lists go in and come out; the app stores them. Retention is a list of rules (a kind of snapshot and how many of the newest
 * to keep); a snapshot that no rule matches, such as a published one, is kept for ever. Restoring never rewrites history: the present
 * state is saved first, then the older one becomes the working one.
 */
import { canonicalJson, sha256Hex } from './canonical'
import type { FeatureDef } from './features'

export type DiffLine = { type: 'same' | 'add' | 'del'; text: string }

/** Line diff by longest common subsequence. Articles are small, so the quadratic table is fine; very long inputs fall back to "all replaced". */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  if (a.length * b.length > 4_000_000) return [...a.map((text) => ({ type: 'del' as const, text })), ...b.map((text) => ({ type: 'add' as const, text }))]
  const t: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++ }
    else if (t[i + 1][j] >= t[i][j + 1]) out.push({ type: 'del', text: a[i++] })
    else out.push({ type: 'add', text: b[j++] })
  }
  while (i < a.length) out.push({ type: 'del', text: a[i++] })
  while (j < b.length) out.push({ type: 'add', text: b[j++] })
  return out
}

/** True when a new text differs enough from the last one that the writer would want to be able to go back: at least 5 changed lines and 40% of the longer text. */
export function isLargeChange(before: string, after: string): boolean {
  const changed = diffLines(before, after).filter((l) => l.type !== 'same').length
  const longer = Math.max(before.split('\n').length, after.split('\n').length)
  return changed >= 5 && changed >= longer * 0.4
}

export interface InlinePart {
  type: 'same' | 'del' | 'add'
  text: string
}

/** One line of a change as shown to the writer: a line only in one version, or a line changed in place with its words marked. */
export type DisplayLine = { type: 'add' | 'del'; text: string } | { type: 'change'; parts: InlinePart[] }

/** Words (a number like 5,000 or a word like don't is one), runs of spaces, and each punctuation mark on its own, so a full stop is not part of the word before it. */
const tokens = (t: string): string[] => t.match(/\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{N}_]+(?:['’][\p{L}]+)*|\s+|[^\s\p{L}\p{N}]/gu) ?? []
const isWord = (t: string): boolean => /[\p{L}\p{N}]/u.test(t)

/** The words of a line changed into the words of another, as one run of parts; undefined when the two lines have too little in common to read as an edit of each other. */
export function inlineDiff(before: string, after: string): InlinePart[] | undefined {
  return inlineDiffScored(before, after)?.parts
}

/** Like `inlineDiff`, with how much of the longer line the two share (0 to 1). */
function inlineDiffScored(before: string, after: string): { parts: InlinePart[]; similarity: number } | undefined {
  const a = tokens(before)
  const b = tokens(after)
  const m = a.length
  const n = b.length
  const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const parts: InlinePart[] = []
  const push = (type: InlinePart['type'], text: string): void => {
    const last = parts[parts.length - 1]
    if (last && last.type === type) last.text += text
    else parts.push({ type, text })
  }
  let kept = 0
  for (let i = 0, j = 0; i < m || j < n; ) {
    if (i < m && j < n && a[i] === b[j]) { push('same', a[i]); if (isWord(a[i])) kept++; i++; j++ } else if (i < m && (j >= n || lcs[i + 1][j] >= lcs[i][j + 1])) push('del', a[i++])
    else push('add', b[j++])
  }
  const words = Math.max(a.filter(isWord).length, b.filter(isWord).length)
  return words > 0 && kept / words >= 0.3 ? { parts, similarity: kept / words } : undefined
}

/**
 * A run of removed lines followed by a run of added lines, with each added line matched to the removed line it is an edit of (in order,
 * best overall similarity), so a line that gained a new neighbour is still compared with its own old self, not with the neighbour.
 */
function alignBlock(dels: string[], adds: string[]): DisplayLine[] {
  const n = dels.length
  const m = adds.length
  const sim = dels.map((d) => adds.map((a) => inlineDiffScored(d, a)))
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], sim[i][j] ? sim[i][j]!.similarity + best[i + 1][j + 1] : 0)
  const out: DisplayLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    const s = sim[i][j]
    if (s && best[i][j] === s.similarity + best[i + 1][j + 1]) { out.push({ type: 'change', parts: s.parts }); i++; j++ }
    else if (best[i][j] === best[i + 1][j]) out.push({ type: 'del', text: dels[i++] })
    else out.push({ type: 'add', text: adds[j++] })
  }
  while (i < n) out.push({ type: 'del', text: dels[i++] })
  while (j < m) out.push({ type: 'add', text: adds[j++] })
  return out
}

/** The changed lines of a comparison, without the unchanged ones; a removed line and an added line that is an edit of it become one line with the changed words marked. */
export function diffForDisplay(lines: readonly DiffLine[]): DisplayLine[] {
  const out: DisplayLine[] = []
  for (let i = 0; i < lines.length; ) {
    if (lines[i].type === 'same') { i++; continue }
    const dels: string[] = []
    const adds: string[] = []
    while (i < lines.length && lines[i].type === 'del') dels.push(lines[i++].text)
    while (i < lines.length && lines[i].type === 'add') adds.push(lines[i++].text)
    out.push(...alignBlock(dels, adds))
  }
  return out
}

export interface RetentionRule<S> {
  /** Which snapshots this rule counts. */
  match: (snapshot: S) => boolean
  /** How many of the newest of them are kept; the oldest go first. */
  max: number
}

/** Adds a snapshot, then drops, for each rule, the oldest matching ones beyond its maximum. A snapshot no rule matches is never dropped. */
export function addSnapshot<S>(snapshots: readonly S[], snapshot: S, rules: readonly RetentionRule<S>[]): S[] {
  const all = [...snapshots, snapshot]
  const drop = new Set<number>()
  for (const rule of rules) {
    const idx = all.map((s, i) => (rule.match(s) ? i : -1)).filter((i) => i >= 0)
    for (const i of idx.slice(0, Math.max(0, idx.length - rule.max))) drop.add(i)
  }
  return all.filter((_, i) => !drop.has(i))
}

export type RestoreResult<S, W> = { ok: true; working: W; list: S[]; from: S } | { ok: false; reason: string }

/**
 * Makes an older snapshot the working state. `present` is the snapshot of the state as it is now (the app builds it and labels it); it is added
 * first, under the same retention, so nothing is lost. `restore` says what the working state is, given the old snapshot (what carries over is the app's).
 */
export function restoreVersion<S, W>(snapshots: readonly S[], index: number, options: { present: S; rules: readonly RetentionRule<S>[]; restore: (snapshot: S, present: S) => W }): RestoreResult<S, W> {
  const from = snapshots[index]
  if (!from) return { ok: false, reason: `No version ${index}.` }
  return { ok: true, working: options.restore(from, options.present), list: addSnapshot(snapshots, options.present, options.rules), from }
}

/** Replaces a snapshot's label (empty removes it). Other snapshots are untouched. */
export function relabelSnapshot<S extends { label?: string }>(snapshots: readonly S[], index: number, label: string): { ok: true; list: S[] } | { ok: false; reason: string } {
  if (!snapshots[index]) return { ok: false, reason: `No version ${index}.` }
  return { ok: true, list: snapshots.map((x, i) => (i === index ? { ...x, label: label.trim() || undefined } : x)) }
}

/** Freezes a value and everything inside it, in place, and returns it. */
export function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as object)) freezeDeep(v)
    Object.freeze(value)
  }
  return value
}

/** A deep copy that cannot be changed afterwards: later edits to the working state cannot reach a snapshot. */
export function frozenCopy<T>(value: T): T {
  return freezeDeep(JSON.parse(JSON.stringify(value)) as T)
}

/** Restoring an earlier version may need the person's yes first. Default off: the screen asks by itself, as it always did. */
export const RESTORE_NEEDS_APPROVAL: FeatureDef = {
  id: 'restoreNeedsApproval',
  description: 'Restoring an earlier version waits for an approval that shows what will be replaced.',
  kind: 'switch',
  default: false,
  who: 'user',
}

export interface StagedRestore {
  index: number
  kind: string
  label?: string
  at: string
  /** Bound to the version chosen and to the text it will replace; a change to either makes the approval void. */
  fingerprint: string
}

type Restorable = { kind: string; label?: string; at: string; markdown: string }

/** What an approval of a restore shows and signs: the version and the present text. */
export async function stageRestore<S extends Restorable>(snapshots: readonly S[], index: number, presentText: string): Promise<{ ok: true; staged: StagedRestore } | { ok: false; reason: string }> {
  const s = snapshots[index]
  if (!s) return { ok: false, reason: `No version ${index}.` }
  const fingerprint = await sha256Hex(canonicalJson({ index, kind: s.kind, label: s.label ?? null, at: s.at, markdown: s.markdown, present: presentText }))
  return { ok: true, staged: { index, kind: s.kind, ...(s.label !== undefined ? { label: s.label } : {}), at: s.at, fingerprint } }
}

/** True only when the fingerprint is the one staged for this version and this present text. */
export async function restoreApproved<S extends Restorable>(snapshots: readonly S[], index: number, presentText: string, fingerprint: string | undefined): Promise<boolean> {
  if (!fingerprint) return false
  const staged = await stageRestore(snapshots, index, presentText)
  return staged.ok && staged.staged.fingerprint === fingerprint
}


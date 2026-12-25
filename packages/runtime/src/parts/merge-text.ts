// Three-way merge of a text two writers changed: what one of them started from, what that one has now, and what is stored now.
// Changes in different places are both kept; where both changed the same words, `mine` wins and `conflict` says so, so the caller can keep
// the other version. Pure: no node:* and no DOM imports.

export interface TextMerge {
  text: string
  /** Both changed the same words differently; `text` has mine there. */
  conflict: boolean
}

interface Edit { start: number; end: number; put: string[] }

const LIMIT = 4_000_000

/** The edits that turn `base` into `next`, in order, by longest common subsequence. */
function edits(base: string[], next: string[]): Edit[] {
  let head = 0
  while (head < base.length && head < next.length && base[head] === next[head]) head++
  let tail = 0
  while (tail < base.length - head && tail < next.length - head && base[base.length - 1 - tail] === next[next.length - 1 - tail]) tail++
  const a = base.slice(head, base.length - tail)
  const b = next.slice(head, next.length - tail)
  if (a.length === 0 && b.length === 0) return []
  // Too long to compare piece by piece: one replacement of the whole middle.
  if (a.length === 0 || b.length === 0 || a.length * b.length > LIMIT) return [{ start: head, end: head + a.length, put: b }]
  const t = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  const out: Edit[] = []
  let open: Edit | undefined
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { open = undefined; i++; j++; continue }
    if (!open) out.push((open = { start: head + i, end: head + i, put: [] }))
    if (j >= b.length || (i < a.length && t[i + 1]![j]! >= t[i]![j + 1]!)) { i++; open.end = head + i }
    else open.put.push(b[j++]!)
  }
  return out
}

/** `base[from..to]` with the edits that fall in it made. */
function applied(base: string[], list: Edit[], from: number, to: number): string {
  let at = from
  let out = ''
  for (const e of list) {
    out += base.slice(at, e.start).join('') + e.put.join('')
    at = e.end
  }
  return out + base.slice(at, to).join('')
}

const overlaps = (a: Edit, b: Edit): boolean => (a.start < b.end && b.start < a.end) || (a.start === a.end && a.start > b.start && a.start < b.end) || (b.start === b.end && b.start > a.start && b.start < a.end)

function merge(base: string[], mine: string[], theirs: string[], finer?: (base: string, mine: string, theirs: string) => TextMerge): TextMerge {
  const m = edits(base, mine)
  const t = edits(base, theirs)
  let text = ''
  let conflict = false
  let at = 0
  let i = 0
  let j = 0
  while (i < m.length || j < t.length) {
    // The next cluster: the earliest edit and everything of either side that overlaps it.
    const first = j >= t.length || (i < m.length && (m[i]!.start < t[j]!.start || (m[i]!.start === t[j]!.start && m[i]!.end <= t[j]!.end))) ? m[i]! : t[j]!
    const from = first.start
    let to = first.end
    const ours: Edit[] = []
    const others: Edit[] = []
    const joins = (e: Edit): boolean => e === first || overlaps(e, { start: from, end: to, put: [] }) || (e.start === from && e.end === e.start && to === from)
    for (;;) {
      if (i < m.length && joins(m[i]!)) { to = Math.max(to, m[i]!.end); ours.push(m[i++]!) }
      else if (j < t.length && joins(t[j]!)) { to = Math.max(to, t[j]!.end); others.push(t[j++]!) }
      else break
    }
    text += base.slice(at, from).join('')
    at = to
    if (others.length === 0) text += applied(base, ours, from, to)
    else if (ours.length === 0) text += applied(base, others, from, to)
    else {
      const a = applied(base, ours, from, to)
      const b = applied(base, others, from, to)
      const was = base.slice(from, to).join('')
      if (a === b) text += a
      // Mine is theirs typed further (a save of what was in the box a moment ago): taking both would double it.
      else if (b !== was && b.startsWith(was) && a.startsWith(b)) text += a
      // Two insertions at the same place take nothing away from each other: both stay.
      else if (from === to) text += b + a
      else if (finer) {
        const inner = finer(base.slice(from, to).join(''), a, b)
        text += inner.text
        conflict ||= inner.conflict
      } else {
        text += a
        conflict = true
      }
    }
  }
  return { text: text + base.slice(at).join(''), conflict }
}

const lines = (t: string): string[] => t.match(/[^\n]*\n|[^\n]+$/g) ?? []
const words = (t: string): string[] => t.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []

export function mergeText(base: string, mine: string, theirs: string): TextMerge {
  if (mine === theirs || theirs === base) return { text: mine, conflict: false }
  if (mine === base) return { text: theirs, conflict: false }
  // Line by line, and word by word inside the lines both changed.
  return merge(lines(base), lines(mine), lines(theirs), (b, m, t) => merge(words(b), words(m), words(t)))
}

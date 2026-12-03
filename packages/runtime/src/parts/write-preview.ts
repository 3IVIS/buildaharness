// What a person is shown before a file write is approved: a unified-style diff of the lines that change, each with its line number and a sign,
// or (for a new file, or a file whose old text could not be read) the first lines of the new text. Pure. The wording is Chat's: two spaces of
// indent, the number of the line in the new text, a sign, the line; at most `maxLines` lines, then "… (truncated)".

export const DIFF_INDENT = '  '
export const DEFAULT_PREVIEW_LINES = 20
const CONTEXT = 3

/** The first `maxLines` lines of a text (or all of them), with a mark where the rest was cut. */
export function previewContent(content: string, maxLines = DEFAULT_PREVIEW_LINES): string {
  return previewLines(content.split('\n'), maxLines)
}

function previewLines(lines: string[], maxLines: number): string {
  if (lines.length <= maxLines) return lines.join('\n')
  return `${lines.slice(0, maxLines).join('\n')}\n… (truncated)`
}

/** Lines with their own end of line kept, so that a missing final newline is a change of the last line. */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

type Row = { sign: ' ' | '+' | '-'; text: string }

/** Longest-common-subsequence line diff; on a tie a deleted line comes before an added one. */
function rows(a: string[], b: string[]): Row[] {
  const t: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  const out: Row[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ sign: ' ', text: a[i]! })
      i++
      j++
    }
    else if (t[i + 1]![j]! >= t[i]![j + 1]!) out.push({ sign: '-', text: a[i++]! })
    else out.push({ sign: '+', text: b[j++]! })
  }
  while (i < a.length) out.push({ sign: '-', text: a[i++]! })
  while (j < b.length) out.push({ sign: '+', text: b[j++]! })
  return out
}

/**
 * The preview of a write. `oldContent` undefined means there is nothing to diff against (a new file, or an old text that could not be
 * captured): the new text is previewed as it is. Otherwise the changed lines with three lines of context around each, numbered as in the
 * new text for a line that stays or is added and as in the old text for one that is removed; "(no changes)" when nothing differs.
 */
export function formatWriteDiff(oldContent: string | undefined, newContent: string, maxLines = DEFAULT_PREVIEW_LINES): string {
  if (oldContent === undefined) return previewContent(newContent, maxLines)
  const all = rows(linesOf(oldContent), linesOf(newContent))
  const numbered: { n: number; sign: Row['sign']; text: string }[] = []
  let oldLine = 1
  let newLine = 1
  for (const r of all) {
    if (r.sign === '-') numbered.push({ n: oldLine++, sign: '-', text: r.text })
    else if (r.sign === '+') numbered.push({ n: newLine++, sign: '+', text: r.text })
    else {
      numbered.push({ n: newLine++, sign: ' ', text: r.text })
      oldLine++
    }
  }
  const changed = numbered.map((r, i) => (r.sign === ' ' ? -1 : i)).filter((i) => i >= 0)
  if (changed.length === 0) return '(no changes)'
  const keep = new Set<number>()
  for (const i of changed) for (let k = Math.max(0, i - CONTEXT); k <= Math.min(numbered.length - 1, i + CONTEXT); k++) keep.add(k)
  const shown = numbered.filter((_, i) => keep.has(i))
  const width = Math.max(...shown.map((r) => String(r.n).length))
  return previewLines(shown.map((r) => `${DIFF_INDENT}${String(r.n).padStart(width, ' ')} ${r.sign}${r.text.replace(/\n$/, '')}`), maxLines)
}

/** One line of a change as a diff engine reports it: the number of the line (new text for a kept or added line, old text for a removed one), its sign and its text. */
export interface DiffEntry { lineNumber: number; sign: ' ' | '+' | '-'; content: string }

/**
 * The text of a write preview from the lines a diff engine found (with their context). For an app that already has an engine whose choice
 * among equal diffs it must keep; `formatWriteDiff` above is the engine-free form. No entries is "(no changes)".
 */
export function renderDiffEntries(entries: readonly DiffEntry[], maxLines = DEFAULT_PREVIEW_LINES): string {
  if (entries.length === 0) return '(no changes)'
  const width = Math.max(...entries.map((e) => String(e.lineNumber).length))
  return previewLines(entries.map((e) => `${DIFF_INDENT}${String(e.lineNumber).padStart(width, ' ')} ${e.sign}${e.content}`), maxLines)
}

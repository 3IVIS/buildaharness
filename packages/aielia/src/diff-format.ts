import { structuredPatch } from 'diff'
import { DIFF_INDENT, previewContent, renderDiffEntries, type DiffEntry } from '@buildaharness/runtime'

const DEFAULT_MAX_LINES = 20
// Visually separates diff content from the surrounding chat prose (the "Wrote X." / "Proposes
// writing to X:" line immediately above it) — matches Claude Code/Codex's own indented-diff
// convention. Two spaces, not colored here: this string is consumed by both the plain readline
// CLI and the Ink TUI (markdown-line.tsx), and the TUI applies its own per-line color via real
// Ink `<Text color>` props (see that file) rather than embedded ANSI, which risks colliding with
// Ink's own dimColor/reset handling. Exported so markdown-line.tsx's diff-line recognition can't
// drift from the indent this file actually emits.
export { DIFF_INDENT }

/**
 * Renders a unified diff of a proposed write against what's already on disk, for both the
 * pre-approval preview (action-approval-service.ts, agent-loop.ts) and the post-write
 * confirmation (action-approval-service.ts) — every competitor CLI (Pi/Codex/Claude Code) shows
 * a diff instead of dumping the full new content, even for a one-line change to an existing file.
 *
 * `oldContent === undefined` covers both "this is a new file" and "old content couldn't be
 * captured" (e.g. binary) — either way there's nothing to diff against, so this falls back to a
 * plain truncated preview of the new content instead of an all-`+` diff, which would just be
 * every line duplicated with a `+` prefix for no benefit.
 */
export function formatWriteDiff(oldContent: string | undefined, newContent: string, maxLines = DEFAULT_MAX_LINES): string {
  if (oldContent === undefined) return previewContent(newContent, maxLines)

  // structuredPatch (not createTwoFilesPatch's text output) so each line can carry its own
  // line number, gutter-style, the way Claude Code's own file-change display does — rather
  // than one "@@ -a,b +c,d @@" hunk header up top the reader has to do the arithmetic from.
  const hunks = structuredPatch('before', 'after', oldContent, newContent, '', '', { context: 3 }).hunks
  const entries: DiffEntry[] = []
  for (const hunk of hunks) {
    let oldLine = hunk.oldStart
    let newLine = hunk.newStart
    for (const rawLine of hunk.lines) {
      // "\ No newline at end of file" is real, standard unified-diff notation (git diff/diff -u
      // emit it too) — but it's about the *file*, not the *change* being reviewed, and it reads
      // as confusing noise in a chat reply rather than a real terminal's diff pager. It isn't a
      // content line either way, so it advances neither counter.
      if (rawLine.startsWith('\\')) continue
      const sign = rawLine[0] as ' ' | '+' | '-'
      const content = rawLine.slice(1)
      if (sign === '-') {
        entries.push({ lineNumber: oldLine, sign, content })
        oldLine++
      } else if (sign === '+') {
        entries.push({ lineNumber: newLine, sign, content })
        newLine++
      } else {
        entries.push({ lineNumber: newLine, sign, content })
        oldLine++
        newLine++
      }
    }
  }
  return renderDiffEntries(entries, maxLines)
}

export { previewContent }

/**
 * An approval question with a write shown whole: `shown` is the shortened diff inside `reason`, `full` the whole one. A surface with
 * no "show all of it" control uses this, so that nothing approved is left out.
 */
export function withWholeWrite(reason: string, shown: string, full: string): string {
  if (shown === full) return reason
  return reason.includes(shown) ? reason.replace(shown, () => full) : `${reason}\n\nThe whole change:\n${full}`
}

// Control, bidirectional and zero-width characters: a terminal filter removes them, and with an escape sequence everything after it.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g

/** Hidden characters written out as their codes, so that what is approved is what is read. */
export function showHiddenCharacters(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(HIDDEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

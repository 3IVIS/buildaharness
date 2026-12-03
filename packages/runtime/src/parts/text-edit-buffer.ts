// Text edit buffer: how a draft is laid out in rows of a fixed width and how a cursor moves in it. Pure; a terminal or
// a form draws the rows and keeps the cursor. Wrapping is by character, as a terminal hard-wraps.

/**
 * One wrapped visual row of the draft. `wraps: true` means the next row continues the same logical (`\n`-delimited)
 * line, which tells a wrap boundary (the cursor snaps to the start of the next row) from a real end of line.
 */
export interface DraftRow {
  text: string
  start: number
  end: number
  wraps: boolean
}

/** Splits `value` into visual rows at `\n` boundaries and, within each logical line, at every `columns`-wide chunk. */
export function wrapDraftIntoRows(value: string, columns: number): DraftRow[] {
  const width = Math.max(1, columns)
  const rows: DraftRow[] = []
  const logicalLines = value.split('\n')
  let offset = 0
  logicalLines.forEach((line, li) => {
    if (line.length === 0) {
      rows.push({ text: '', start: offset, end: offset, wraps: false })
    } else {
      for (let i = 0; i < line.length; i += width) {
        const text = line.slice(i, i + width)
        const start = offset + i
        const end = start + text.length
        rows.push({ text, start, end, wraps: end < offset + line.length })
      }
    }
    offset += line.length
    if (li < logicalLines.length - 1) offset += 1 // the '\n' itself
  })
  return rows
}

/** Maps a character offset into the draft to its (row, col) among `rows`. */
export function offsetToRowCol(rows: DraftRow[], cursor: number): { row: number; col: number } {
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!
    if (cursor < row.end) return { row: r, col: cursor - row.start }
    if (cursor === row.end && !row.wraps) return { row: r, col: cursor - row.start }
  }
  const last = rows[rows.length - 1]
  return last ? { row: rows.length - 1, col: last.text.length } : { row: 0, col: 0 }
}

/** Inverse of {@link offsetToRowCol}, clamping both row and column into range (keeps the column when moving a row up or down). */
export function rowColToOffset(rows: DraftRow[], row: number, col: number): number {
  const clampedRow = Math.max(0, Math.min(row, rows.length - 1))
  const target = rows[clampedRow]
  if (!target) return 0
  return target.start + Math.max(0, Math.min(col, target.text.length))
}

/** Home = start of the current logical (`\n`-delimited) line, not the current visual row. */
export function homeOffset(value: string, cursor: number): number {
  return value.lastIndexOf('\n', cursor - 1) + 1
}

/** End = end of the current logical line, not the current visual row. */
export function endOffset(value: string, cursor: number): number {
  const idx = value.indexOf('\n', cursor)
  return idx === -1 ? value.length : idx
}

/** Keeps the cursor's row inside a `maxRows`-tall window, scrolling the least needed. */
export function computeViewportStart(prevStart: number, cursorRow: number, totalRows: number, maxRows: number): number {
  if (totalRows <= maxRows) return 0
  let start = prevStart
  if (cursorRow < start) start = cursorRow
  if (cursorRow > start + maxRows - 1) start = cursorRow - maxRows + 1
  return Math.max(0, Math.min(start, totalRows - maxRows))
}

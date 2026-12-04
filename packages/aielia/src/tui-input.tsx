import { useEffect, useRef, useState } from 'react'
import { Box, Text, useInput, usePaste, useWindowSize } from 'ink'
import {
  applyEditorKey,
  clearDraft,
  computeViewportStart,
  emptyInputEditor,
  endOffset,
  homeOffset,
  offsetToRowCol,
  pasteText,
  rowColToOffset,
  wrapDraftIntoRows,
  type DraftRow,
  type InputEditorState,
} from '@buildaharness/runtime'

/** @default 5 — the plan's own "grows up to 5 rows, then scrolls internally" number. */
const DEFAULT_MAX_ROWS = 5
/** Round border (1 col each side) + paddingX (1 col each side) eaten out of the terminal width before wrapping text. */
const BOX_CHROME_WIDTH = 4

export { wrapDraftIntoRows, offsetToRowCol, rowColToOffset, homeOffset, endOffset, computeViewportStart }
export type { DraftRow }

export interface TuiInputProps {
  /** Question text for a pending askYesNo/askLine prompt (Decision 1's override seam) — undefined means ordinary chat mode. Shown as a label above the box, since it's real information (the question being asked), unlike chat mode's old static "you" label, which was dropped in favor of a placeholder inside the box (see `placeholder` below). */
  promptLabel?: string
  /** Faint placeholder shown inside the (empty) box in chat mode, replacing the old "you" label above it. */
  placeholder?: string
  /** Called when Enter submits a non-empty draft in chat mode. Also appended to in-session history. */
  onSubmitChat: (line: string) => void
  /** Called when Enter resolves a pending prompt (promptLabel set). Not added to chat history. */
  onSubmitPrompt: (line: string) => void
  /** Terminal width; defaults to the live width from Ink's useWindowSize. Pass explicitly for a deterministic wrap width in tests. */
  columns?: number
  /** Max input box height in rows before internal scrolling kicks in. */
  maxRows?: number
  isActive?: boolean
}

export function TuiInput(props: TuiInputProps): React.JSX.Element {
  const { promptLabel, placeholder = 'Type your message here', onSubmitChat, onSubmitPrompt, maxRows = DEFAULT_MAX_ROWS, isActive = true } = props

  // The draft, cursor and history are one value, changed by the shared `applyEditorKey` (runtime `parts/input-editor`).
  const [editor, setEditor] = useState<InputEditorState>(emptyInputEditor)
  const { value, cursor } = editor

  // A question appearing (or going away) must not inherit a half-typed draft: pressing Enter would submit that draft as
  // the answer (an approval prompt reads any text starting with "y" as yes). History is kept; only the draft is dropped.
  const previousPromptLabel = useRef(promptLabel)
  useEffect(() => {
    if (previousPromptLabel.current === promptLabel) return
    previousPromptLabel.current = promptLabel
    setEditor(clearDraft)
  }, [promptLabel])

  const windowSize = useWindowSize()
  const terminalColumns = props.columns ?? windowSize.columns
  const wrapWidth = Math.max(1, terminalColumns - BOX_CHROME_WIDTH)

  const rows = wrapDraftIntoRows(value, wrapWidth)
  const { row: cursorRow, col: cursorCol } = offsetToRowCol(rows, cursor)

  // Mutated during render, not via setState — this is a derived scroll cache keyed off the
  // current row layout/cursor, not independent state, so it doesn't need its own re-render.
  const viewportStartRef = useRef(0)
  viewportStartRef.current = computeViewportStart(viewportStartRef.current, cursorRow, rows.length, maxRows)
  const viewportStart = viewportStartRef.current

  usePaste(
    (text) => {
      setEditor(pasteText(editor, text))
    },
    { isActive },
  )

  useInput(
    (input, key) => {
      const step = applyEditorKey(editor, input, key, wrapWidth, promptLabel !== undefined)
      setEditor(step.state)
      if (step.submit?.kind === 'prompt') onSubmitPrompt(step.submit.line)
      else if (step.submit) onSubmitChat(step.submit.line)
    },
    { isActive },
  )

  const visibleRows = rows.slice(viewportStart, viewportStart + maxRows)

  return (
    <Box flexDirection="column">
      {promptLabel !== undefined && (
        <Text bold color="yellow">
          {promptLabel}
        </Text>
      )}
      <Box borderStyle="round" borderColor={promptLabel !== undefined ? 'yellow' : 'cyan'} flexDirection="column" paddingX={1}>
        {promptLabel === undefined && value.length === 0 ? (
          <Text dimColor>{placeholder}</Text>
        ) : (
          visibleRows.map((row, i) => {
            const absoluteRow = viewportStart + i
            if (absoluteRow !== cursorRow) {
              return <Text key={absoluteRow}>{row.text.length > 0 ? row.text : ' '}</Text>
            }
            const before = row.text.slice(0, cursorCol)
            const atCursor = row.text[cursorCol] ?? ' '
            const after = row.text.slice(cursorCol + 1)
            return (
              <Text key={absoluteRow}>
                {before}
                <Text inverse>{atCursor}</Text>
                {after}
              </Text>
            )
          })
        )}
      </Box>
    </Box>
  )
}

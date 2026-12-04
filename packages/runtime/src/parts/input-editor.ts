/**
 * The state and key handling of a multi-line input box with history, as plain functions.
 *
 * A draft with a cursor and a list of sent lines. A key press (or pasted text) gives the next state and, when Enter sent
 * the draft, the line to send. Enter right after a backslash makes a newline instead; Up and Down move between the
 * wrapped rows of the draft first and recall earlier lines only at the first or last row; a question being asked has no
 * history and sent answers are not kept in it. The layout (wrapping, row and column of the cursor) is `text-edit-buffer`.
 *
 * Pure: no node:*, no DOM, no UI library. The surface keeps the one state value, draws it, and calls `sent` callbacks.
 */
import { endOffset, homeOffset, offsetToRowCol, rowColToOffset, wrapDraftIntoRows } from './text-edit-buffer'

export interface InputEditorState {
  value: string
  /** Offset into `value`. */
  cursor: number
  /** Lines sent in chat mode, oldest first. */
  history: string[]
  /** The history entry shown, or null while the draft is the user's own. */
  historyIndex: number | null
  /** The draft that was being typed when history recall began. */
  pendingDraft: string
}

/** The keys the handling reads; a surface's key event fits it. */
export interface EditorKey {
  upArrow?: boolean
  downArrow?: boolean
  leftArrow?: boolean
  rightArrow?: boolean
  home?: boolean
  end?: boolean
  backspace?: boolean
  delete?: boolean
  return?: boolean
  ctrl?: boolean
  meta?: boolean
  tab?: boolean
  escape?: boolean
  pageUp?: boolean
  pageDown?: boolean
}

/** A line the user sent: an answer to the question being asked, or a chat message. */
export interface EditorSubmit {
  kind: 'prompt' | 'chat'
  line: string
}

export interface EditorStep {
  state: InputEditorState
  submit?: EditorSubmit
}

export function emptyInputEditor(): InputEditorState {
  return { value: '', cursor: 0, history: [], historyIndex: null, pendingDraft: '' }
}

/** The draft dropped (a question appeared or went away) with the history kept: half-typed text must not become the answer. */
export function clearDraft(state: InputEditorState): InputEditorState {
  return { ...state, value: '', cursor: 0, historyIndex: null, pendingDraft: '' }
}

/** Text typed or pasted, inserted at the cursor. */
export function insertText(state: InputEditorState, text: string): InputEditorState {
  const { value, cursor } = state
  return { ...state, value: value.slice(0, cursor) + text + value.slice(cursor), cursor: cursor + text.length }
}

/** Pasted text as inserted: line ends are normalised to a newline. */
export function pasteText(state: InputEditorState, text: string): InputEditorState {
  return insertText(state, text.replace(/\r\n?/g, '\n'))
}

function recall(state: InputEditorState, index: number): InputEditorState {
  const entry = state.history[index]!
  return { ...state, historyIndex: index, value: entry, cursor: entry.length }
}

/**
 * One key press. `wrapWidth` is the width the draft is wrapped at; `promptActive` is true while a question is being asked
 * (Enter then answers it and nothing is added to history).
 */
export function applyKey(state: InputEditorState, input: string, key: EditorKey, wrapWidth: number, promptActive: boolean): EditorStep {
  const { value, cursor } = state
  if (key.upArrow || key.downArrow) {
    const rows = wrapDraftIntoRows(value, wrapWidth)
    const { row, col } = offsetToRowCol(rows, cursor)
    if (key.upArrow) {
      if (row > 0) return { state: { ...state, cursor: rowColToOffset(rows, row - 1, col) } }
      if (promptActive || state.history.length === 0) return { state }
      if (state.historyIndex === null) return { state: recall({ ...state, pendingDraft: value }, state.history.length - 1) }
      if (state.historyIndex > 0) return { state: recall(state, state.historyIndex - 1) }
      return { state }
    }
    if (row < rows.length - 1) return { state: { ...state, cursor: rowColToOffset(rows, row + 1, col) } }
    if (promptActive || state.historyIndex === null) return { state }
    if (state.historyIndex < state.history.length - 1) return { state: recall(state, state.historyIndex + 1) }
    return { state: { ...state, historyIndex: null, value: state.pendingDraft, cursor: state.pendingDraft.length } }
  }
  if (key.leftArrow) return { state: { ...state, cursor: Math.max(0, cursor - 1) } }
  if (key.rightArrow) return { state: { ...state, cursor: Math.min(value.length, cursor + 1) } }
  if (key.home) return { state: { ...state, cursor: homeOffset(value, cursor) } }
  if (key.end) return { state: { ...state, cursor: endOffset(value, cursor) } }
  if (key.backspace) {
    if (cursor === 0) return { state }
    return { state: { ...state, value: value.slice(0, cursor - 1) + value.slice(cursor), cursor: cursor - 1 } }
  }
  if (key.delete) return { state: { ...state, value: value.slice(0, cursor) + value.slice(cursor + 1) } }
  if (key.return) {
    // Trailing-backslash convention: swap it for a literal newline instead of sending.
    if (cursor > 0 && value[cursor - 1] === '\\') return { state: { ...state, value: value.slice(0, cursor - 1) + '\n' + value.slice(cursor) } }
    if (value.length === 0) return { state }
    const sent: EditorSubmit = { kind: promptActive ? 'prompt' : 'chat', line: value }
    const cleared = clearDraft(state)
    return { state: promptActive ? cleared : { ...cleared, history: [...state.history, value] }, submit: sent }
  }
  if (key.ctrl || key.meta || key.tab || key.escape || key.pageUp || key.pageDown) return { state }
  if (input.length > 0) return { state: insertText(state, input) }
  return { state }
}

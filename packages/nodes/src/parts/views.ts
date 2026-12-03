// View models: pure logic a screen draws (text, state, lists, gestures, layout, text editing). No DOM, no node:*.
import { anything, bool, code, effects, list, never, note, num, obj, oneOf, optional, part, str, RUNTIME } from './schema'

const segment = obj({ text: str, match: bool }, ['text', 'match'])
const swipeRecord = obj({ messageId: str, action: oneOf('archive', 'later') }, ['messageId', 'action'])
const swipeLog = obj({ done: list(swipeRecord), undone: list(swipeRecord) }, ['done', 'undone'])
const todoFlow = obj({ queue: list(obj({ id: str, title: str }, ['id', 'title'])), approved: list(str), skipped: list(str), editing: str }, ['queue', 'approved', 'skipped'])
const draftRow = obj({ text: str, start: num, end: num, wraps: bool }, ['text', 'start', 'end', 'wraps'])
const windowRange = obj({ start: num, end: num }, ['start', 'end'])

export const viewParts = [
  part({
    id: 'parts.view_text',
    description: 'Text a screen draws: a local timestamp ("today 09:35", "yesterday", "6 Oct 2026"), markdown stripped from a snippet, a clip at a word boundary, a search snippet around the first query word, query words marked as segments, the liveness label ("Thinking…", "Working… 42s") and a file name with a safe timestamp.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['formatTimestamp', 'stripMarkdown', 'clipAtWord', 'highlightSegments', 'searchSnippet', 'formatLivenessLabel', 'timestampedFileName', 'LIVENESS_COUNTER_AFTER_S'], types: ['TextSegment'] },
    operations: [
      { export: 'formatTimestamp', description: 'A local timestamp for a list row; a value that is not a date comes back unchanged.', input: obj({ iso: str }, ['iso']), code: [optional('now', 'The current time (Date).')], output: str },
      { export: 'stripMarkdown', description: 'Plain text from markdown: table pipes, emphasis markers, backticks and heading hashes dropped, white space collapsed.', input: obj({ text: str }, ['text']), code: [], output: str },
      { export: 'clipAtWord', description: 'The text cut at a word boundary within `max` characters, with an ellipsis when cut.', input: obj({ text: str, max: num }, ['text', 'max']), code: [], output: str },
      { export: 'highlightSegments', description: 'The content split into segments, those that equal a query word (lowercase letters and digits) marked.', input: obj({ content: str, query: str }, ['content', 'query']), code: [], output: list(segment), returns: 'TextSegment' },
      { export: 'searchSnippet', description: 'A one-line snippet around the first query word of a long text.', input: obj({ content: str, query: str, maxLen: num }, ['content', 'query']), code: [], output: str },
      { export: 'formatLivenessLabel', description: 'The label of a running turn: "Thinking…" or "Working…" at first, "Working… 42s" once the wait passes three seconds.', input: obj({ elapsedMs: num, hasProgress: bool }, ['elapsedMs', 'hasProgress']), code: [], output: str },
      { export: 'timestampedFileName', description: 'A file name `<prefix>-<time>.<extension>` with colons and dots of the time written as dashes.', input: obj({ prefix: str, extension: str }, ['prefix', 'extension']), code: [optional('now', 'The current time (Date).')], output: str },
    ],
    effects: effects('none'),
    failure: never('Total on typed input; a bad date is returned unchanged.'),
    limits: 'Strings in, strings out; the wording of a surface (labels, names of roles) is its own. `formatTimestamp` uses the local time zone.',
    docs: note('View text'),
  }),
  part({
    id: 'parts.view_state',
    description: 'State a screen subscribes to: a store with `subscribe` and `getSnapshot` (the shape React and Ink take) that tells its listeners on every `set`, and the classing of a block of captured output as error, plan, assistant, tool or system from the prefixes the app gives.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['SettableViewStore', 'createViewStore', 'classifyLogBlock', 'stripLeadingLabel'], types: ['ViewStore', 'LineKind', 'LineClassRules'] },
    operations: [
      { export: 'createViewStore', description: 'A store holding one value.', input: obj(), code: [code('initial', 'The first value.')], returns: 'SettableViewStore' },
      { export: 'createViewStore', method: 'set', description: 'Replace the value and tell every listener.', input: obj(), code: [code('value', 'The new value.')] },
      { export: 'classifyLogBlock', description: 'The kind of a merged output block: standard error is `error`; a plan marker `plan`; an open stream or the assistant label `assistant`; a tool prefix `tool`; else `system`.', input: obj({ mergedText: str, streamedReplyWasOpen: bool, stream: oneOf('stdout', 'stderr') }, ['mergedText', 'streamedReplyWasOpen', 'stream']), code: [code('rules', 'The three prefixes (LineClassRules).', 'LineClassRules')], output: oneOf('user', 'assistant', 'tool', 'error', 'system', 'margin', 'plan', 'approval') },
      { export: 'stripLeadingLabel', description: 'The text without a leading label, the blank line before it and the white space after it (one space only with `spaceAfter: "one"`).', input: obj({ text: str, label: str, spaceAfter: oneOf('one', 'all') }, ['text', 'label']), code: [], output: str },
    ],
    effects: effects('none'),
    failure: never('Cannot fail on typed input; a listener that throws throws from `set`.'),
    limits: 'The app\'s own state (which lines exist, when a turn starts) is its own; this is the store and the class rule.',
    docs: note('View state'),
  }),
  part({
    id: 'parts.list_view',
    description: 'A list a screen draws, over any item type: rows with group headers, the window of rows to draw for a scroll position, the scroll that keeps a row in view, keyboard movement that skips headers, and the keys of a shift-selected range.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['groupListRows', 'dayKey', 'todayOrEarlier', 'windowRange', 'scrollToRow', 'itemIndices', 'nextActive', 'rangeKeys'], types: ['ListRow', 'WindowRange', 'NavKey'] },
    operations: [
      { export: 'groupListRows', description: 'Rows for the items in order, with a header row before each new group.', input: obj(), code: [code('items', 'The items.'), code('groupOf', 'The group name of an item.'), code('keyOf', 'The row key of an item.')], output: list(anything), returns: 'ListRow' },
      { export: 'todayOrEarlier', description: '"Today" for a date on or after the day of `now`, else "Earlier".', input: obj({ iso: str }, ['iso']), code: [code('now', 'The current time (Date).')], output: oneOf('Today', 'Earlier') },
      { export: 'windowRange', description: 'The rows to draw for a scroll position: the visible ones plus an overscan.', input: obj({ scrollTop: num, viewport: num, rowHeight: num, total: num, overscan: num }, ['scrollTop', 'viewport', 'rowHeight', 'total']), code: [], output: windowRange, returns: 'WindowRange' },
      { export: 'scrollToRow', description: 'The scroll position that shows a row with the least movement.', input: obj({ scrollTop: num, viewport: num, rowHeight: num, index: num }, ['scrollTop', 'viewport', 'rowHeight', 'index']), code: [], output: num },
      { export: 'itemIndices', description: 'The indexes of the item rows.', input: obj(), code: [code('rows', 'The rows.', 'ListRow')], output: list(num) },
      { export: 'nextActive', description: 'The next active row for ArrowDown, ArrowUp, Home or End, skipping headers.', input: obj({ active: num, key: oneOf('ArrowDown', 'ArrowUp', 'Home', 'End') }, ['key']), code: [code('rows', 'The rows.', 'ListRow')], output: num },
      { export: 'rangeKeys', description: 'The keys of the item rows between two row indexes, in either order.', input: obj({ a: num, b: num }, ['a', 'b']), code: [code('rows', 'The rows.', 'ListRow'), optional('keyOf', 'The key of an item; the row key by default.')], output: list(str) },
    ],
    effects: effects('none'),
    failure: never('Cannot fail on typed input; an empty list gives no active row.'),
    limits: 'Sorting, threading and what a row shows are the app\'s; this is the row list and how it moves.',
    docs: note('List view'),
  }),
  part({
    id: 'parts.gesture_log',
    description: 'State for a touch layout, as plain values: where a dragged sheet settles (closed, half, full), what a horizontal swipe does (archive, later, or nothing under a threshold), a swipe log that undoes the latest swipe, and an approve, edit and skip queue that holds the current item while it is edited.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['settleSheet', 'swipeOutcome', 'emptySwipeLog', 'applySwipe', 'undoSwipe', 'startTodoFlow', 'currentTodo', 'stepTodoFlow', 'SWIPE_THRESHOLD'], types: ['SheetState', 'SwipeAction', 'SwipeRecord', 'SwipeLog', 'TodoFlowItem', 'TodoFlow', 'TodoFlowStep'] },
    operations: [
      { export: 'settleSheet', description: 'Where a sheet settles, from the covered fraction (0 to 1) and the release velocity (positive upward).', input: obj({ fraction: num, velocity: num }, ['fraction']), code: [], output: oneOf('closed', 'half', 'full') },
      { export: 'swipeOutcome', description: 'The action of a horizontal drag: right archives, left sets aside, a short drag nothing.', input: obj({ dx: num, threshold: num }, ['dx']), code: [], output: oneOf('archive', 'later') },
      { export: 'applySwipe', description: 'The log with a swipe added; the undone list is cleared.', input: obj({ log: swipeLog, rec: swipeRecord }, ['log', 'rec']), code: [], output: swipeLog, returns: 'SwipeLog' },
      { export: 'undoSwipe', description: 'The log without the latest swipe, and that swipe for the caller to reverse.', input: obj({ log: swipeLog }, ['log']), code: [], output: obj({ log: swipeLog, undone: swipeRecord }, ['log']) },
      { export: 'startTodoFlow', description: 'A queue of items to approve, edit or skip.', input: obj({ queue: list(obj({ id: str, title: str }, ['id', 'title'])) }, ['queue']), code: [], output: todoFlow, returns: 'TodoFlow' },
      { export: 'stepTodoFlow', description: 'The queue after approve, edit, skip or done-edit; approve and skip move on, edit holds the current item.', input: obj({ f: todoFlow, step: oneOf('approve', 'edit', 'skip', 'done-edit') }, ['f', 'step']), code: [], output: todoFlow, returns: 'TodoFlow' },
    ],
    effects: effects('none'),
    failure: never('Cannot fail on typed input; a step on an empty queue changes nothing.'),
    limits: 'Reversing a swipe at the provider is the caller\'s; the log only says what to reverse. Touch handling itself is the screen\'s.',
    docs: note('Gesture log'),
  }),
  part({
    id: 'parts.responsive_layout',
    description: 'Which layout a width gets (phone, tablet, desktop) from breakpoints the app can set, the same from a media-query test, the width of a resizable side column kept within its limits and the room there is, and whether a reader sits beside the list, below it or replaces it.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['layoutFor', 'layoutFromMedia', 'clampSide', 'readerPlacement', 'DEFAULT_LAYOUT_METRICS'], types: ['LayoutMode', 'LayoutMetrics'] },
    operations: [
      { export: 'layoutFor', description: 'The layout of a width.', input: obj({ width: num }, ['width']), code: [optional('m', 'Breakpoints and sizes (LayoutMetrics).', 'LayoutMetrics')], output: oneOf('phone', 'tablet', 'desktop') },
      { export: 'layoutFromMedia', description: 'The layout from a media-query test; no test reads as a phone.', input: obj(), code: [optional('matches', 'A function from a media query to whether it matches.'), optional('m', 'LayoutMetrics.', 'LayoutMetrics')], output: oneOf('phone', 'tablet', 'desktop') },
      { export: 'clampSide', description: 'The side column width within its minimum, its maximum and the room there is.', input: obj({ px: num, room: num }, ['px']), code: [optional('m', 'LayoutMetrics.', 'LayoutMetrics')], output: num },
      { export: 'readerPlacement', description: 'Beside, below or replacing the list.', input: obj({ mode: oneOf('phone', 'tablet', 'desktop'), viewportWidth: num, sideWidth: num, railPinned: bool }, ['mode', 'viewportWidth', 'sideWidth', 'railPinned']), code: [optional('m', 'LayoutMetrics.', 'LayoutMetrics')], output: oneOf('beside', 'below', 'replace') },
    ],
    effects: effects('none'),
    failure: never('Cannot fail on typed input.'),
    limits: 'Reading the real window width or media query is the screen\'s (it supplies `matches`).',
    docs: note('Responsive layout'),
  }),
  part({
    id: 'parts.text_edit_buffer',
    description: 'How a draft is laid out for a fixed-width text box and how the cursor moves in it: character wrapping into rows, offset to row and column and back, Home and End of the logical line, and the scroll window that keeps the cursor row in view.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['wrapDraftIntoRows', 'offsetToRowCol', 'rowColToOffset', 'homeOffset', 'endOffset', 'computeViewportStart'], types: ['DraftRow'] },
    operations: [
      { export: 'wrapDraftIntoRows', description: 'The visual rows of a draft at a column width; a row says whether the next continues its line.', input: obj({ value: str, columns: num }, ['value', 'columns']), code: [], output: list(draftRow), returns: 'DraftRow' },
      { export: 'offsetToRowCol', description: 'The row and column of a cursor offset; a wrap boundary snaps to the next row, a line end stays.', input: obj({ cursor: num }, ['cursor']), code: [code('rows', 'The rows.', 'DraftRow')], output: obj({ row: num, col: num }, ['row', 'col']) },
      { export: 'rowColToOffset', description: 'The offset of a row and column, clamped into range (for moving a row up or down).', input: obj({ row: num, col: num }, ['row', 'col']), code: [code('rows', 'The rows.', 'DraftRow')], output: num },
      { export: 'homeOffset', description: 'The start of the cursor\'s logical line.', input: obj({ value: str, cursor: num }, ['value', 'cursor']), code: [], output: num },
      { export: 'endOffset', description: 'The end of the cursor\'s logical line.', input: obj({ value: str, cursor: num }, ['value', 'cursor']), code: [], output: num },
      { export: 'computeViewportStart', description: 'The first visible row of a window of `maxRows`, scrolled the least needed to show the cursor row.', input: obj({ prevStart: num, cursorRow: num, totalRows: num, maxRows: num }, ['prevStart', 'cursorRow', 'totalRows', 'maxRows']), code: [], output: num },
    ],
    effects: effects('none'),
    failure: never('Cannot fail on typed input; a width below one counts as one.'),
    limits: 'Key handling, history and drawing the cursor are the surface\'s. Wrapping is by character, not by word.',
    docs: note('Text edit buffer'),
  }),
]

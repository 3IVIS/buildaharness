import { describe, expect, it } from 'vitest'
import { clipAtWord, formatLivenessLabel, formatTimestamp, highlightSegments, searchSnippet, stripMarkdown, timestampedFileName } from './view-text'
import { classifyLogBlock, SettableViewStore, stripLeadingLabel } from './view-state'
import { groupListRows, itemIndices, nextActive, rangeKeys, scrollToRow, todayOrEarlier, windowRange } from './list-view'
import { applySwipe, currentTodo, emptySwipeLog, settleSheet, startTodoFlow, stepTodoFlow, swipeOutcome, undoSwipe } from './gesture-log'
import { clampSide, layoutFor, layoutFromMedia, readerPlacement } from './responsive-layout'
import { computeViewportStart, endOffset, homeOffset, offsetToRowCol, rowColToOffset, wrapDraftIntoRows } from './text-edit-buffer'

describe('view_text', () => {
  it('formats timestamps and leaves a bad value alone', () => {
    const now = new Date(2026, 9, 7, 12, 0)
    expect(formatTimestamp(new Date(2026, 9, 7, 9, 35).toISOString(), now)).toBe('today 09:35')
    expect(formatTimestamp(new Date(2026, 9, 6, 23, 0).toISOString(), now)).toBe('yesterday')
    expect(formatTimestamp(new Date(2025, 0, 1).toISOString(), now)).toBe('1 Jan 2025')
    expect(formatTimestamp('garbage', now)).toBe('garbage')
  })
  it('strips markdown, clips at a word and highlights query tokens', () => {
    expect(stripMarkdown('# Title\n| a | b |\n|---|---|\n**bold** `code`')).toBe('Title a b bold code')
    expect(clipAtWord('hello brave new world', 14)).toBe('hello brave…')
    expect(clipAtWord('short', 14)).toBe('short')
    expect(highlightSegments('Find the Needle here', 'needle HERE')).toEqual([
      { text: 'Find the ', match: false }, { text: 'Needle', match: true }, { text: ' ', match: false }, { text: 'here', match: true }, { text: '', match: false },
    ])
    expect(highlightSegments('abc', '!!')).toEqual([{ text: 'abc', match: false }])
  })
  it('snippets, liveness label and file names', () => {
    const long = `${'word '.repeat(60)}needle ${'tail '.repeat(40)}`
    expect(searchSnippet('a  b\nc', 'x')).toBe('a b c')
    expect(searchSnippet(long, 'needle')).toContain('needle')
    expect(searchSnippet(long, 'zzz').endsWith('…')).toBe(true)
    expect(formatLivenessLabel(0, false)).toBe('Thinking…')
    expect(formatLivenessLabel(2999, true)).toBe('Working…')
    expect(formatLivenessLabel(42_000, false)).toBe('Working… 42s')
    expect(timestampedFileName('x', 'md', new Date('2026-10-07T12:34:56.789Z'))).toBe('x-2026-10-07T12-34-56-789Z.md')
  })
})

describe('view_state', () => {
  const rules = { planPrefix: '▤', assistantPrefix: 'Aielia>', toolPrefixes: ['  >', '!'] }
  it('classifies a block', () => {
    expect(classifyLogBlock('x', false, 'stderr', rules)).toBe('error')
    expect(classifyLogBlock(' ▤ p', false, 'stdout', rules)).toBe('plan')
    expect(classifyLogBlock('anything', true, 'stdout', rules)).toBe('assistant')
    expect(classifyLogBlock('\nAielia> hi', false, 'stdout', rules)).toBe('assistant')
    expect(classifyLogBlock('> read', false, 'stdout', { ...rules, toolPrefixes: ['>'] })).toBe('tool')
    expect(classifyLogBlock('plain', false, 'stdout', rules)).toBe('system')
  })
  it('strips a leading label', () => {
    expect(stripLeadingLabel('\nAielia>  hi', 'Aielia>', 'one')).toBe(' hi')
    expect(stripLeadingLabel('\nAielia>  hi', 'Aielia>')).toBe('hi')
    expect(stripLeadingLabel('a.b x', 'a.b')).toBe('x')
    expect(stripLeadingLabel('axb x', 'a.b')).toBe('axb x')
  })
  it('tells listeners on set and stops after unsubscribe', () => {
    const s = new SettableViewStore<string[]>([])
    let n = 0
    const off = s.subscribe(() => n++)
    s.set(['a'])
    off()
    s.set(['b'])
    expect({ n, snap: s.getSnapshot() }).toEqual({ n: 1, snap: ['b'] })
  })
})

describe('list_view', () => {
  const items = [{ id: 'a', at: '2026-10-07T10:00:00Z' }, { id: 'b', at: '2026-10-07T09:00:00Z' }, { id: 'c', at: '2026-10-01T09:00:00Z' }]
  const rows = groupListRows(items, (i) => todayOrEarlier(i.at, new Date('2026-10-07T12:00:00Z')), (i) => i.id)
  it('groups with header rows', () => {
    expect(rows.map((r) => (r.kind === 'header' ? r.label : r.key))).toEqual(['Today', 'a', 'b', 'Earlier', 'c'])
    expect(itemIndices(rows)).toEqual([1, 2, 4])
  })
  it('moves the active row over headers', () => {
    expect(nextActive(rows, undefined, 'ArrowDown')).toBe(1)
    expect(nextActive(rows, 2, 'ArrowDown')).toBe(4)
    expect(nextActive(rows, 4, 'ArrowDown')).toBe(4)
    expect(nextActive(rows, 1, 'ArrowUp')).toBe(1)
    expect(nextActive(rows, 4, 'Home')).toBe(1)
    expect(nextActive(rows, 1, 'End')).toBe(4)
    expect(nextActive([], 0, 'Home')).toBeUndefined()
  })
  it('selects a range in either order', () => {
    expect(rangeKeys(rows, 1, 4)).toEqual(['a', 'b', 'c'])
    expect(rangeKeys(rows, 4, 2)).toEqual(['b', 'c'])
    expect(rangeKeys(rows, 0, 0)).toEqual([])
  })
  it('windows and scrolls', () => {
    expect(windowRange(0, 100, 20, 50)).toEqual({ start: 0, end: 11 })
    expect(windowRange(0, 100, 20, 0)).toEqual({ start: 0, end: 0 })
    expect(windowRange(1000, 100, 20, 50, 0)).toEqual({ start: 50, end: 50 })
    expect(scrollToRow(0, 100, 20, 2)).toBe(0)
    expect(scrollToRow(0, 100, 20, 5)).toBe(20)
    expect(scrollToRow(200, 100, 20, 2)).toBe(40)
  })
})

describe('gesture_log', () => {
  it('settles a sheet', () => {
    expect([0.1, 0.5, 0.9].map((f) => settleSheet(f))).toEqual(['closed', 'half', 'full'])
    expect(settleSheet(0.1, 0.9)).toBe('half')
    expect(settleSheet(0.9, -0.9)).toBe('half')
  })
  it('swipes and undoes', () => {
    expect([-80, -79, 79, 80].map((d) => swipeOutcome(d))).toEqual(['later', null, null, 'archive'])
    let log = applySwipe(applySwipe(emptySwipeLog(), { messageId: 'a', action: 'archive' }), { messageId: 'b', action: 'later' })
    const r = undoSwipe(log)
    expect(r.undone).toEqual({ messageId: 'b', action: 'later' })
    log = applySwipe(r.log, { messageId: 'c', action: 'archive' })
    expect(log.undone).toEqual([])
    expect(undoSwipe(emptySwipeLog()).undone).toBeUndefined()
  })
  it('steps the to-do queue and holds it while editing', () => {
    let f = startTodoFlow([{ id: '1', title: 'one' }, { id: '2', title: 'two' }])
    f = stepTodoFlow(f, 'edit')
    expect(stepTodoFlow(f, 'approve')).toBe(f)
    f = stepTodoFlow(stepTodoFlow(f, 'done-edit'), 'approve')
    expect(currentTodo(f)?.id).toBe('2')
    f = stepTodoFlow(f, 'skip')
    expect(f).toMatchObject({ approved: ['1'], skipped: ['2'], queue: [] })
    expect(stepTodoFlow(f, 'approve')).toBe(f)
  })
})

describe('responsive_layout', () => {
  it('picks a layout and reads it from media queries', () => {
    expect([639, 640, 959, 960].map((w) => layoutFor(w))).toEqual(['phone', 'tablet', 'tablet', 'desktop'])
    expect(layoutFromMedia(undefined)).toBe('phone')
    expect(layoutFromMedia((q) => q.includes('960'))).toBe('desktop')
    expect(layoutFromMedia((q) => q.includes('640'))).toBe('tablet')
    expect(layoutFromMedia(() => false)).toBe('phone')
  })
  it('clamps the side column and places the reader', () => {
    expect([clampSide(0), clampSide(1000), clampSide(1000, 500), clampSide(1000, 100)]).toEqual([260, 640, 500, 260])
    expect(readerPlacement('phone', 2000, 340, true)).toBe('replace')
    expect(readerPlacement('tablet', 720, 340, true)).toBe('beside')
    expect(readerPlacement('tablet', 719, 340, true)).toBe('below')
    expect(readerPlacement('desktop', 1300, 340, false)).toBe('beside')
    expect(readerPlacement('desktop', 1270, 340, true)).toBe('below')
  })
})

describe('text_edit_buffer', () => {
  it('wraps by character and by newline', () => {
    expect(wrapDraftIntoRows('', 10)).toEqual([{ text: '', start: 0, end: 0, wraps: false }])
    expect(wrapDraftIntoRows('abcdefgh', 3).map((r) => [r.text, r.wraps])).toEqual([['abc', true], ['def', true], ['gh', false]])
    expect(wrapDraftIntoRows('ab\n\ncd', 10).map((r) => r.start)).toEqual([0, 3, 4])
  })
  it('maps offsets to rows and back, and tells a wrap from a newline', () => {
    const rows = wrapDraftIntoRows('abcdef\ngh', 3)
    expect(offsetToRowCol(rows, 3)).toEqual({ row: 1, col: 0 })
    expect(offsetToRowCol(rows, 6)).toEqual({ row: 1, col: 3 })
    expect(offsetToRowCol(rows, 99)).toEqual({ row: 2, col: 2 })
    expect(rowColToOffset(rows, 5, 9)).toBe(9)
    expect(rowColToOffset(rows, -1, 1)).toBe(1)
    expect(rowColToOffset([], 0, 0)).toBe(0)
  })
  it('finds line ends and keeps the cursor in view', () => {
    expect([homeOffset('ab\ncd', 4), homeOffset('ab\ncd', 1), endOffset('ab\ncd', 0), endOffset('ab\ncd', 4)]).toEqual([3, 0, 2, 5])
    expect(computeViewportStart(0, 7, 9, 5)).toBe(3)
    expect(computeViewportStart(6, 2, 9, 5)).toBe(2)
    expect(computeViewportStart(3, 3, 5, 5)).toBe(0)
  })
})

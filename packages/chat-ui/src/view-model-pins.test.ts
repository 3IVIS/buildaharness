// Pins the behaviour of the pure view logic before it moved into runtime parts (queue item 22). The snapshots were
// written from the original code; the thin callers must keep producing them.
import { describe, expect, it } from 'vitest'
import { formatTimestamp } from '@buildaharness/runtime'
import { clampChat, layoutFor, readerPlacement } from './email/email-layout'
import { applySwipe, currentTodo, emptySwipeLog, settleSheet, startTodoFlow, stepTodoFlow, swipeOutcome, undoSwipe, type TodoFlowStep } from '@buildaharness/runtime'
import { itemIndices, nextActive, rangeIds, scrollToRow, windowRange, groupRows, type ListItem, type ListRow, type NavKey } from './email/message-list'
import type { Message } from '@buildaharness/aielia'

const msg = (id: string, date: string): Message => ({ id, threadId: id, date, flags: { read: true } }) as unknown as Message
const item = (id: string, date: string): ListItem => ({ id, threadId: id, latest: msg(id, date), count: 1, unread: false, messageIds: [id] })

describe('view model pins', () => {
  it('formatTimestamp', () => {
    const now = new Date(2026, 9, 7, 12, 0)
    const cases = [new Date(2026, 9, 7, 9, 35), new Date(2026, 9, 6, 23, 0), new Date(2026, 9, 5, 1, 0), new Date(2025, 0, 1, 0, 0)].map((d) => d.toISOString())
    expect([...cases, 'garbage', ''].map((c) => formatTimestamp(c, now))).toMatchSnapshot()
  })

  it('layout', () => {
    expect([0, 639, 640, 959, 960, 2000].map(layoutFor)).toMatchSnapshot()
    expect([0, 100, 260, 340, 640, 900, 1000].map((p) => [clampChat(p), clampChat(p, 500), clampChat(p, 100)])).toMatchSnapshot()
    const out: string[] = []
    for (const mode of ['phone', 'tablet', 'desktop'] as const) for (const w of [500, 800, 1100, 1400, 1800]) for (const pinned of [true, false]) out.push(`${mode}/${w}/${pinned}=${readerPlacement(mode, w, 340, pinned)}`)
    expect(out).toMatchSnapshot()
  })

  it('gestures', () => {
    const settle: Array<[number, number?]> = [[0], [0.1], [0.2], [0.5], [0.7], [1], [0.1, 0.9], [0.1, -0.9], [0.5, 0.9], [0.5, -0.9], [0.9, 0.9], [0.9, -0.9], [0.3, 0.6]]
    expect(settle.map(([f, v]) => settleSheet(f, v))).toMatchSnapshot()
    expect([-200, -80, -79, 0, 79, 80, 200].map((dx) => swipeOutcome(dx))).toMatchSnapshot()
    let log = emptySwipeLog()
    log = applySwipe(log, { messageId: 'a', action: 'archive' })
    log = applySwipe(log, { messageId: 'b', action: 'later' })
    const u1 = undoSwipe(log)
    const u2 = undoSwipe(undoSwipe(u1.log).log)
    expect({ log, u1, u2, empty: undoSwipe(emptySwipeLog()), reswipe: applySwipe(u1.log, { messageId: 'c', action: 'archive' }) }).toMatchSnapshot()
    const steps: TodoFlowStep[] = ['approve', 'edit', 'approve', 'done-edit', 'skip', 'approve', 'skip', 'edit']
    let f = startTodoFlow([{ id: '1', title: 'one' }, { id: '2', title: 'two' }, { id: '3', title: 'three' }])
    const trail = [f]
    for (const s of steps) { f = stepTodoFlow(f, s); trail.push(f) }
    expect({ trail, current: trail.map(currentTodo) }).toMatchSnapshot()
  })

  it('list navigation', () => {
    const items = [item('a', '2026-10-07T10:00:00.000Z'), item('b', '2026-10-07T09:00:00.000Z'), item('c', '2026-10-01T09:00:00.000Z'), item('d', '2026-09-01T09:00:00.000Z')]
    const rows = groupRows(items, new Date('2026-10-07T12:00:00.000Z'))
    expect(rows.map((r: ListRow) => (r.kind === 'header' ? r.label : r.item.id))).toMatchSnapshot()
    expect(itemIndices(rows)).toMatchSnapshot()
    const keys: NavKey[] = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    expect(keys.flatMap((k) => [undefined, 0, 1, 2, 4, 9].map((a) => `${k}@${a}=${nextActive(rows, a, k)}`))).toMatchSnapshot()
    expect(nextActive([], 0, 'Home')).toBeUndefined()
    expect([[1, 4], [4, 1], [0, 0], [0, 9]].map(([a, b]) => rangeIds(rows, a, b))).toMatchSnapshot()
    const win: Array<[number, number, number, number, number?]> = [[0, 100, 20, 50], [0, 100, 20, 0], [-5, 100, 0, 10], [95, 100, 20, 50], [1000, 100, 20, 50], [0, 100, 20, 50, 0]]
    expect(win.map(([s, v, h, t, o]) => windowRange(s, v, h, t, o))).toMatchSnapshot()
    const scr: Array<[number, number, number, number]> = [[0, 100, 20, 0], [0, 100, 20, 5], [200, 100, 20, 2], [0, 100, 20, 4], [50, 100, 20, 3]]
    expect(scr.map(([s, v, h, i]) => scrollToRow(s, v, h, i))).toMatchSnapshot()
  })
})

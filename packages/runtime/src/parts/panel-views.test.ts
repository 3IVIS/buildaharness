import { describe, it, expect } from 'vitest'
import * as p from './panel-views'

describe('panel views', () => {
  it('offers the memory modes and labels the saving button', () => {
    expect(p.MEMORY_MODE_OPTIONS.map((o) => o.value)).toEqual(['staged', 'auto', 'user_only'])
    expect(p.memorySavingLabel(true)).toBe('Resume saving memory')
    expect(p.memorySavingLabel(false)).toBe('Stop saving memory')
    expect(p.showTidyButton(undefined)).toBe(true)
    expect(p.showTidyButton({ consolidation: false })).toBe(false)
  })
  it('builds the memory rows', () => {
    expect(p.pendingFactRow({ text: 't', flagged: true, previouslyRejected: true }).flags).toHaveLength(2)
    expect(p.pendingFactRow({ text: 't' }).flags).toEqual([])
    expect(p.proposalLine({ kind: 'merge', touchesUserAsserted: true, text: 'x', reason: 'r' })).toBe('[merge] (touches something you said yourself) -> "x" r')
    expect(p.proposalLine({ kind: 'drop', reason: 'r' })).toBe('[drop] r')
    const rows = p.historyRows([
      { seq: 1, op: 'add', store: 'facts', factId: 'f1', after: { text: 'a' } },
      { seq: 2, op: 'undo', store: 'facts', factId: 'f1' },
      { seq: 3, op: 'forget', store: 'facts', factId: 'f2', erased: true },
      { seq: 4, op: 'forget', store: 'facts', factId: 'f3', before: { text: 'b' } },
      { seq: 5, op: 'forget', store: 'facts', factId: 'f9' },
    ])
    expect(rows.map((r) => r.seq)).toEqual([5, 4, 3, 2, 1])
    expect(rows[0]).toEqual({ seq: 5, text: '#5 forget [facts] f9', canUndo: true })
    expect(rows[1]!.text).toBe('#4 forget [facts] b')
    expect(rows[2]).toMatchObject({ text: '#3 forget [facts] (erased by you)', canUndo: false })
    expect(rows[3]!.canUndo).toBe(false)
    expect(p.canRestoreArchived(0, 1, true)).toBe(true)
    expect(p.canRestoreArchived(1, 1, true)).toBe(false)
    expect(p.canRestoreArchived(0, 1, false)).toBe(false)
    expect(p.digestLine({ createdAt: '2026-12-04T10:00:00Z', oneLine: 'did x' })).toBe('2026-12-04 did x')
  })
  it('words goals', () => {
    expect(p.goalVisibilityLabel('done')).toBe('')
    expect(p.goalVisibilityLabel('carried_over')).toBe('Carried over')
    expect(p.taskSummaryText({ total: 0, complete: 0, failed: 0, pending: 0 })).toBe('No tasks yet')
    expect(p.taskSummaryText({ total: 5, complete: 2, failed: 1, pending: 2 })).toBe('2/5 complete, 1 failed, 2 pending')
    expect(p.threadBadge({ isActive: true, status: 'x' })).toEqual({ text: 'ACTIVE', active: true })
    expect(p.threadBadge({ isActive: false, status: 'DONE' })).toEqual({ text: 'DONE', active: false })
    expect(p.siblingsLabel(undefined, [1])).toBeNull()
    expect(p.siblingsLabel('sub', [1])).toBe('sub sibling')
    expect(p.siblingsLabel('sub', [1, 2])).toBe('sub siblings')
    expect(p.goalsPanelState(null)).toBe('loading')
    expect(p.goalsPanelState({ threads: [] })).toBe('empty')
    expect(p.goalsPanelState({ threads: [1] })).toBe('threads')
  })
  it('words search hits', () => {
    expect(p.roleLabel('assistant')).toBe('Aielia')
    expect(p.roleLabel('user')).toBe('You')
    expect(p.roleLabel('tool')).toBe('tool')
    expect(p.hitAriaLabel('user', 'now', 'hi')).toBe('You message, now: hi')
    expect(p.noResultsText(' x ')).toBe('No results for "x".')
  })
  it('prepares the plan export and the viewer handshake', () => {
    const meta = p.planExportMeta({ nodes: { a: { node_type: 'task', metadata: {} }, g: { node_type: 'goal', metadata: { description: 'D' } } }, tokens: 7 }, new Date('2026-12-04T10:20:30Z'))
    expect(meta).toEqual({ goal: 'D', timestamp: '2026-12-04 10:20 UTC', tokens: 7 })
    expect(p.planExportMeta({ nodes: {}, tokens: 0 }, new Date(0)).goal).toBe('')
    expect(p.isViewerReady({ type: 'ready' }, true)).toBe(true)
    expect(p.isViewerReady({ type: 'ready' }, false)).toBe(false)
    expect(p.isViewerReady(null, true)).toBe(false)
    expect(p.viewerLoadErrorText(new Error('x'))).toBe('x')
    expect(p.viewerLoadErrorText('y')).toBe('y')
  })
  it('numbers list buttons from 1 and defaults the memory lists', () => {
    expect(p.listSelector(0)).toBe('1')
    expect(p.memoryPanelLists({})).toEqual({ restorable: 0, proposals: [], digests: [] })
    expect(p.memoryPanelLists({ restorableCount: 2, proposals: ['a'], digests: ['d'] })).toEqual({ restorable: 2, proposals: ['a'], digests: ['d'] })
  })
  it('reads a search hit as plain text with a snippet', () => {
    const v = p.searchHitView({ role: 'assistant', content: '**bold** words '.repeat(30), at: 5 }, (at) => `t${at}`)
    expect(v.roleText).toBe('Aielia')
    expect(v.when).toBe('t5')
    expect(v.content.startsWith('bold words')).toBe(true)
    expect(v.label).toBe(`Aielia message, t5: ${v.content}`)
    expect(v.snippet.length).toBeLessThanOrEqual(163)
  })
  it('runs a search: blank clears, a hit list is reported, a failure is reported and passed on', async () => {
    const log: string[] = []
    const report = { clear: () => log.push('clear'), start: () => log.push('start'), done: (h: string[]) => log.push(`done ${h.length}`), failed: () => log.push('failed') }
    await p.runSearchFlow('   ', async () => ['x'], report)
    await p.runSearchFlow(' a ', async (q) => [q, q], report)
    await expect(p.runSearchFlow('a', async () => { throw new Error('x') }, report)).rejects.toThrow('x')
    expect(log).toEqual(['clear', 'start', 'done 2', 'start', 'failed'])
  })
  it('labels a goal thread row once', () => {
    expect(p.goalThreadRow({ isActive: true, status: 'x', visibility: 'done', relationToSiblings: 'parallel', siblingIds: ['a', 'b'] })).toMatchObject({ badge: { text: 'ACTIVE', active: true }, siblings: 'parallel siblings' })
    expect(p.goalThreadRow({ isActive: false, status: 'paused', visibility: 'carried_over' }).badge).toEqual({ text: 'paused', active: false })
  })
})

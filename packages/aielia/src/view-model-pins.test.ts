// Pins the TUI view logic before it moved into runtime parts (queue item 22); snapshots come from the original code.
import { describe, expect, it } from 'vitest'
import { EventLogBridge, formatLivenessLabel, StatusBridge } from './tui-app.js'
import { computeViewportStart, endOffset, homeOffset, offsetToRowCol, rowColToOffset, wrapDraftIntoRows } from './tui-input.js'
import { defaultExportFilename, defaultMemoryExportFilename, formatSearchResults } from './cli-session.js'
import { PLAN_LINE_PREFIX, ICONS } from './cli-icons.js'

describe('tui view pins', () => {
  it('text edit buffer', () => {
    const values = ['', 'hello', 'abcdefgh', 'ab\ncd', 'ab\n\ncd', 'abcdef\ngh', '\n']
    const out: unknown[] = []
    for (const v of values) for (const w of [0, 1, 3, 10]) {
      const rows = wrapDraftIntoRows(v, w)
      out.push({ v, w, rows })
      for (let c = 0; c <= v.length + 1; c++) {
        const rc = offsetToRowCol(rows, c)
        out.push([c, rc, rowColToOffset(rows, rc.row, rc.col), rowColToOffset(rows, rc.row - 1, rc.col), rowColToOffset(rows, rc.row + 1, rc.col + 5), homeOffset(v, c), endOffset(v, c)])
      }
    }
    expect(out).toMatchSnapshot()
    const vp: number[] = []
    for (const total of [3, 5, 9]) for (const prev of [0, 2, 6]) for (const cur of [0, 3, 8]) vp.push(computeViewportStart(prev, cur, total, 5))
    expect(vp).toMatchSnapshot()
  })

  it('view text', () => {
    expect([0, 999, 2000, 2999, 3000, 42_000, 600_000].flatMap((ms) => [formatLivenessLabel(ms, false), formatLivenessLabel(ms, true)])).toMatchSnapshot()
    const now = new Date('2026-10-07T12:34:56.789Z')
    expect([defaultExportFilename(now), defaultMemoryExportFilename(now)]).toMatchSnapshot()
    const long = `${'word '.repeat(60)}needle ${'tail '.repeat(40)}`
    const hits = [
      { sessionId: 'abcdefghijkl', at: '2026-10-07T10:00:00Z', role: 'user', content: long },
      { sessionId: 'abc', at: '2026-10-07T10:00:00Z', role: 'assistant', content: 'short  text\nwith   spaces' },
      { sessionId: 'abc', at: '2026-10-07T10:00:00Z', role: 'assistant', content: long },
    ] as unknown as Parameters<typeof formatSearchResults>[0]
    expect([formatSearchResults(hits, 'needle'), formatSearchResults(hits, 'zzz'), formatSearchResults(hits, ''), formatSearchResults([], 'q')]).toMatchSnapshot()
  })

  it('view state', () => {
    const b = new EventLogBridge()
    const events: Array<Parameters<EventLogBridge['handleEvent']>[0]> = [
      { type: 'line', stream: 'stdout', lines: ['', 'Aielia> hi there', 'second'] },
      { type: 'line', stream: 'stderr', lines: ['boom'] },
      { type: 'line', stream: 'stdout', lines: [`${PLAN_LINE_PREFIX} the plan`] },
      { type: 'line', stream: 'stdout', lines: [`  ${ICONS.toolStep} read_file x`] },
      { type: 'line', stream: 'stdout', lines: ['plain system'] },
      { type: 'token', text: 'Streamed ' },
      { type: 'line', stream: 'stdout', lines: ['rest'] },
      { type: 'progress', text: 'working' },
    ]
    const snaps: unknown[] = []
    for (const e of events) { b.handleEvent(e); const s = b.getSnapshot(); snaps.push({ ...s, lastActivityAt: undefined }) }
    expect(snaps).toMatchSnapshot()
    const s = new StatusBridge()
    let n = 0
    s.subscribe(() => n++)
    s.set(['a', 'b'])
    expect({ snap: s.getSnapshot(), n }).toMatchSnapshot()
  })
})

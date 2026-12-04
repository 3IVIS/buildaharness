import { describe, expect, it } from 'vitest'
import {
  beginPlanDecision, createSessionState, explainBlock, explainInputOf, exportFailedText, exportPath, narrowPlanNodes, noteNoTrace, parsePlanEdits, planApprovalBlock,
  planBlock, planDecisionForKey, planGraphStaticView, planMemoryExport, planSketchRequest, planTranscriptExport, recordTurnResult, resetForNewSession, resolvePlanCommand,
  routePlanCommand, runCheckpointCommand, runCostCommand, runGoalsCommand, runMemoryShow, runSearchCommand, runStatusCommand, runUndoActionCommand, runUndoCommand,
  stagePlanApproval, type PlanSnapshotLike,
} from './session-handlers'

const snapshot: PlanSnapshotLike = {
  templateName: 'Tidy',
  successCriteria: 'clean',
  rationale: 'because',
  tasks: [{ id: 't1', riskLevel: 'HIGH', description: 'a' }, { id: 't2', riskLevel: 'MEDIUM', description: 'b' }, { id: 't3', description: 'c' }],
  reviewNotes: ['n1'],
}

describe('session state', () => {
  it('records a reply turn, keeping the plan of a fast-path turn without a plan status', () => {
    const s = createSessionState<string, string[], string, string, unknown, number>()
    s.lastPlanStatus = 'plan'
    recordTurnResult(s, { harnessSkipped: true, trace: 'T', sources: ['x'] }, { fastPathReason: 'fast', price: (u) => u })
    expect(s).toMatchObject({ lastTrace: undefined, lastNoTraceReason: 'fast', lastPlanStatus: 'plan', lastSources: ['x'], lastTurnUsage: undefined })
    recordTurnResult(s, { harnessSkipped: false, trace: 'T', answerClaim: 'c', planStatus: undefined, usage: 2 }, { fastPathReason: 'fast', price: (u) => u * 10 })
    expect(s).toMatchObject({ lastTrace: 'T', lastNoTraceReason: undefined, lastPlanStatus: undefined, lastTurnUsage: 20, lastAnswerClaim: 'c' })
  })
  it('leaves trace, reason and plan alone for a resolved staged action', () => {
    const s = createSessionState<string, string[], string, string>()
    s.lastPlanStatus = 'plan'
    noteNoTrace(s, 'staged write approved')
    recordTurnResult(s, { harnessSkipped: true, sources: [] }, { pendingActionId: 'p1', fastPathReason: 'fast', price: (u) => u })
    expect(s.lastNoTraceReason).toBe('staged write approved')
    expect(s.lastPlanStatus).toBe('plan')
  })
  it('clears the display state for a new session but not the answer claim or tool steps', () => {
    const s = createSessionState<string, string, string, string, unknown, number>()
    Object.assign(s, { lastTrace: 'T', lastSources: 'S', lastAnswerClaim: 'C', lastPlanStatus: 'P', lastTurnUsage: 3, lastNoTraceReason: 'r', pendingPlanApproval: { id: 'i', message: 'm', snapshot: undefined } })
    resetForNewSession(s)
    expect(s).toMatchObject({ lastTrace: undefined, lastSources: undefined, lastAnswerClaim: 'C', lastPlanStatus: undefined, lastTurnUsage: undefined, lastNoTraceReason: undefined, pendingPlanApproval: undefined })
  })
  it('builds the explain input and block', () => {
    const s = createSessionState<string, string, string, string>()
    s.lastTrace = 'T'
    expect(explainInputOf(s, 'inj')).toEqual({ trace: 'T', noTraceReason: undefined, answerClaim: undefined, memoryInjection: 'inj', sources: undefined, toolSteps: [], planStatus: undefined })
    expect(explainBlock(['a', 'b'])).toBe('\na\nb\n')
  })
})

describe('plan commands', () => {
  it('shows the plan with a marker only when one is drafted', () => {
    const s = createSessionState()
    expect(planBlock(s, (g) => [`none ${String(g)}`], 'M', 'goals')).toBe('\nnone goals\n')
    s.lastPlanStatus = {}
    expect(planBlock(s, () => ['plan'], 'M')).toBe('\nM\nplan\n')
  })
  it('words a staged plan', () => {
    expect(planApprovalBlock(snapshot, 'M')).toBe(
      '\nM\nPlan ready for approval: Tidy\nSuccess criteria: clean\nWhy: because\n  ! [HIGH] t1 — a\n  · [MEDIUM] t2 — b\n  ○ [LOW] t3 — c\nReview notes:\n  - n1\n',
    )
    expect(planApprovalBlock({ successCriteria: 's', tasks: [] }, 'M')).toBe('\nM\nPlan ready for approval (custom plan)\nSuccess criteria: s\n')
  })
  it('drops unknown task ids with a note', () => {
    const r = parsePlanEdits(snapshot, 't1, zz', 't2=Reword; qq=x; t3=')
    expect(r.edits).toEqual({ cancelTaskIds: ['t1'], editedTasks: [{ id: 't2', description: 'Reword' }] })
    expect(r.ignoredNote).toBe('  [ignoring unknown task id(s): zz, qq]')
    expect(parsePlanEdits(snapshot, '', '')).toEqual({ edits: {} })
  })
  it('maps keys and routes words', () => {
    expect(['t', 'e', 'y', 'n', 'd'].map(planDecisionForKey)).toEqual(['approve_trusted', 'approve_with_edits', 'approve', 'decline', 'decline'])
    expect(routePlanCommand(['graph', 'x'], true)).toEqual({ kind: 'graph', args: ['x'] })
    expect(routePlanCommand(['graph'], false)).toEqual({ kind: 'show' })
    expect(routePlanCommand(['sketch', 'a'], false)).toEqual({ kind: 'sketch', args: ['a'] })
    expect(routePlanCommand(['trust'], false)).toEqual({ kind: 'approval', sub: 'trust' })
    expect(planSketchRequest(['  '])).toEqual({ kind: 'usage', text: '\nUsage: /plan sketch <request>\n' })
    expect(planSketchRequest(['a', 'b'])).toMatchObject({ kind: 'run', request: 'a b' })
  })
  it('resolves a plan decision from the pending plan', () => {
    const s = createSessionState<unknown, unknown, unknown, unknown, PlanSnapshotLike>()
    expect(resolvePlanCommand(s, 'approve')).toEqual({ kind: 'none', text: '\nNo plan is awaiting approval.\n' })
    stagePlanApproval(s, { id: 'p', message: 'm', snapshot: undefined }, 'pending')
    expect(resolvePlanCommand(s, 'edit').kind).toBe('unavailable')
    expect(resolvePlanCommand(s, 'trust')).toMatchObject({ kind: 'decide', decision: 'approve_trusted', needsEdits: false })
    beginPlanDecision(s, 'approved')
    expect(s.pendingPlanApproval).toBeUndefined()
    expect(s.lastNoTraceReason).toBe('approved')
  })
  it('lists dependencies when the graph is too wide and falls back to the checklist when it cannot be drawn', () => {
    const nodes = [{ id: 'a', status: 'done', label: 'A', deps: [] }, { id: 'b', status: 'todo', label: 'B', deps: ['a'] }]
    expect(planGraphStaticView(nodes, { ok: true, fits: false, lines: [] }, 40).blocks).toEqual(['\n[plan graph is wider than 40 columns] dependency list:\n', '  [done] a — A', '  [todo] b — B  (after: a)', ''])
    expect(planGraphStaticView(nodes, { ok: false, message: 'no' }, 40)).toEqual({ blocks: ['\n[plan graph unavailable: no] showing the checklist instead.'], checklist: true })
    expect(planGraphStaticView(nodes, { ok: true, fits: true, lines: ['x', 'y'] }, 40)).toEqual({ blocks: ['\nx\ny\n'], checklist: false })
    expect(narrowPlanNodes(nodes, 'a')).toBeUndefined()
    expect(narrowPlanNodes([{ id: 't__1' }, { id: 'u__1' }], 't')).toEqual([{ id: 't__1' }])
  })
})

describe('session commands', () => {
  it('reports a checkpoint', async () => {
    const ports = { clear: async () => ({ cleared: true, stepsUsed: 3, currentNode: 'n' }), status: async () => ({ present: true, stepsUsed: 2, currentNode: 'm', failedResumeAttempts: 1 }) }
    expect(await runCheckpointCommand(['clear'], ports)).toContain('was at step 3, node "n"')
    expect(await runCheckpointCommand([], ports)).toContain('failed to resume 1 time in a row so far')
    expect(await runCheckpointCommand([], { ...ports, status: async () => ({ present: false, failedResumeAttempts: 0 }) })).toContain('No checkpoint present')
  })
  it('formats status from the state', async () => {
    const s = createSessionState()
    s.lastPlanStatus = {}
    const text = await runStatusCommand(s, { transcriptLength: async () => 4, undoLogEntries: async () => [1], spendCapLine: async () => 'cap', format: (i) => JSON.stringify(i) })
    expect(text).toBe('\n{"transcriptLength":4,"planActive":true,"undoLogEntries":[1],"spendCapLine":"cap"}\n')
  })
  it('plans exports', () => {
    const resolve = (cwd: string, n: string) => `${cwd}/${n}`
    expect(exportPath(['a', 'b.md'], '/w', () => 'd.md', resolve)).toBe('/w/a b.md')
    expect(exportPath([], '/w', () => 'd.md', resolve)).toBe('/w/d.md')
    expect(planTranscriptExport(0, 'p', () => 'c')).toEqual({ kind: 'nothing', text: '\nNothing to export yet.\n' })
    expect(planTranscriptExport(1, 'p', () => 'c')).toMatchObject({ kind: 'write', path: 'p', doneText: '\n✓ Exported 1 message to p\n' })
    expect(planTranscriptExport(2, 'p', () => 'c')).toMatchObject({ doneText: '\n✓ Exported 2 messages to p\n' })
    expect(planMemoryExport('p', () => 'c').doneText).toBe('\n✓ Exported learned memory to p\n')
    expect(exportFailedText('boom')).toBe('\n[error] boom\n')
  })
  it('undoes the last exchange and warns about reminders', async () => {
    const s = createSessionState<string, string, string, string, unknown, unknown, { tool: string; input: Record<string, unknown> }>()
    s.lastTrace = 'T'
    s.lastTurnToolSteps = [{ tool: 'create_reminder', input: { text: 'milk' } }]
    const ports = { transcript: async () => [1], plan: () => ({ nothingToUndo: false, wasPendingApproval: false }), undoLast: async () => ({ undone: true }) }
    const text = await runUndoCommand(s, ports)
    expect(text).toContain('Removed the last exchange (1 user message, 1 assistant reply).')
    expect(text).toContain('a reminder created in that exchange ("milk") is still active')
    expect(s.lastTrace).toBeUndefined()
    expect(s.lastTurnToolSteps).toEqual([])
    expect(await runUndoCommand(s, { ...ports, plan: () => ({ nothingToUndo: true }) })).toBe('\nNothing to undo.\n')
    expect(await runUndoCommand(s, { ...ports, undoLast: async () => ({ undone: false }) })).toBe('\nNothing to undo.\n')
    expect(await runUndoCommand(s, { ...ports, plan: () => ({ nothingToUndo: false, wasPendingApproval: true }) })).toContain('the pending message awaiting approval')
  })
  it('lists, errors or asks to confirm an undo-action', async () => {
    const ports = {
      parse: (a: readonly string[]) => (a.length ? { kind: 'stage' as const, id: a[0] } : { kind: 'list' as const }),
      list: async () => ['e'],
      formatListing: (e: string[]) => e.join(','),
      stage: async (id: string) => (id === 'bad' ? { status: 'error', message: 'nope' } : { status: 'staged', reason: 'undo it', pendingActionId: 'pa' }),
    }
    expect(await runUndoActionCommand([], ports)).toEqual({ kind: 'text', text: '\ne\n' })
    expect(await runUndoActionCommand(['bad'], ports)).toEqual({ kind: 'text', text: '\n✗ nope\n' })
    expect(await runUndoActionCommand(['x'], ports)).toEqual({ kind: 'confirm', header: '\n[needs approval — revert] undo it', question: 'Apply this revert? (y/N) ', pendingActionId: 'pa' })
  })
  it('formats cost, memory, search, goals', async () => {
    const s = createSessionState<unknown, unknown, unknown, unknown, unknown, number>()
    s.lastTurnUsage = 7
    expect(await runCostCommand(s, { spendCapLine: async () => undefined, spendState: async () => ({ cumulativeInputTokens: 1, cumulativeOutputTokens: 2, cumulativeCostUsd: 3 }), format: (i) => JSON.stringify(i) })).toBe(
      '\n{"lastTurn":7,"session":{"inputTokens":1,"outputTokens":2,"costUsd":3}}\n',
    )
    const mem = { summary: async () => 'SUM', status: async () => 'ST', formatStatus: (s: string) => s, formatSummary: (s: string) => s }
    expect(await runMemoryShow({ ...mem, digestCount: async () => 0 })).toBe('\nST\n\nSUM\n')
    expect(await runMemoryShow({ ...mem, digestCount: async () => 2 })).toBe('\nST\n\nSUM\n\nSession digests stored: 2 (/memory forget digest [id] erases them; /memory export includes them).\n')
    expect(await runSearchCommand([' '], { search: async () => 1, format: () => 'x' })).toBe('\nUsage: /search <query>\n')
    expect(await runSearchCommand(['a', 'b'], { search: async (q) => q, format: (h, q) => `${h}|${q}` })).toBe('\na b|a b\n')
    expect(await runGoalsCommand({ state: async () => 'G', format: (g) => `f${g}` })).toBe('\nfG\n')
  })
})

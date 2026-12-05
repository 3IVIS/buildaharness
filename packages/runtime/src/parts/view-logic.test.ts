import { describe, expect, it, vi } from 'vitest'
import { LogViewBridge, PlanPaneBridge, PromptViewBridge, TurnActivityTracker } from './terminal-view'
import { healthRowsView, layerGroupState, settingsPatch, usageTableView, withLayerChoice } from './settings-view'
import { commentChanges, describeVersionChange, groupSources, sectionUnderCursor, splitAddress, textFingerprint, usageText, codeLinesOf } from './write-view'
import { createTurnExplainer, buildWhyChain, nodeDisplayName, verificationHealthLabel } from './turn-explain'
import { formatCostSummary, formatMemoryStatus, formatTranscriptMarkdown, formatUndoLogListing } from './session-formatters'

const rules = { planPrefix: '[plan]', assistantPrefix: 'Bot>', toolPrefixes: ['* '] }

describe('terminal view', () => {
  it('merges streamed tokens with the closing line and strips the label', () => {
    const log = new LogViewBridge({ rules, sanitize: (t) => t })
    log.handleEvent({ type: 'token', text: 'Bot> Hi the' })
    log.handleEvent({ type: 'line', lines: ['re!'], stream: 'stdout' })
    expect(log.getSnapshot().lines.map((l) => l.text)).toEqual(['Hi there!', ''])
    expect(log.getSnapshot().lines[0].kind).toBe('assistant')
  })
  it('keeps the liveness on until every dispatch settles', async () => {
    const log = new LogViewBridge({ rules, sanitize: (t) => t })
    const t = new TurnActivityTracker(log)
    log.beginTurn()
    await t.track(async () => undefined)
    expect(log.getSnapshot().turnInFlight).toBe(false)
  })
  it('answers a yes/no prompt only on a leading y', async () => {
    const p = new PromptViewBridge((s) => s)
    const a = p.askYesNo('Apply?')
    expect(p.getSnapshot()?.question).toBe('Apply?')
    p.submit(' Yes')
    expect(await a).toBe(true)
  })
  it('brackets the plan pane with an empty frame and ignores identical updates', async () => {
    const raw = vi.fn()
    const pane = new PlanPaneBridge<string>(raw, 0, 0)
    await pane.open(['a'])
    expect(raw).toHaveBeenCalledWith('\x1b[?1049h')
    expect(pane.getSnapshot().mode).toBe('pane')
    await pane.close()
    expect(raw).toHaveBeenLastCalledWith('\x1b[?1049l')
  })
})

describe('settings view', () => {
  it('sends only what changed and stores a layer choice only when it differs from the default', () => {
    expect(settingsPatch({ a: 1, b: 2 }, { a: 1, b: 3 }, ['a', 'b'])).toEqual({ b: 2 })
    expect(withLayerChoice({ x: true }, 'x', false, false)).toEqual({})
    expect(withLayerChoice(undefined, 'y', true, false)).toEqual({ y: true })
    expect(layerGroupState([{ id: 'x', defaultOn: true }], undefined, new Set(['x']), () => 0)).toEqual({ on: 1, total: 1, needsAttention: true })
  })
  it('builds the usage table and the health rows', () => {
    expect(usageTableView(undefined, { inputTokens: 0, outputTokens: 0 }, 'proxy')).toEqual({ empty: true, text: 'No usage yet this session.' })
    const v = usageTableView(undefined, { inputTokens: 1500, outputTokens: 2, costUsd: 0.5 }, 'claude-cli')
    expect(v).toMatchObject({ empty: false, rows: [{ label: 'This session', cost: '~$0.5000' }] })
    expect(healthRowsView([{ label: 'net', ok: false, detail: 'down' }])[0].text).toBe('net — down')
  })
})

describe('write view', () => {
  it('words usage, groups sources by file and cuts code context', () => {
    expect(usageText(500, { usd: 0, inputTokens: 0, outputTokens: 0, calls: 0 })).toBe('no model call · 500 ms')
    expect(textFingerprint('ab')).toMatch(/^2:/)
    expect(splitAddress('https://x.org/a/b.md?q=1')).toEqual({ name: 'b.md', dir: 'https://x.org/a/' })
    const meta = {
      sources: [{ id: 's1', kind: 'code' as const, freshness: 'current' as const, address: 'f.ts' }, { id: 's2', kind: 'code' as const, freshness: 'current' as const, address: 'f.ts' }],
      claims: [{ id: 'c1', position: 3, quote: 'q' }],
      links: [{ id: 'l1', kind: 'supported_by', from: { type: 'claim', id: 'c1' }, to: { type: 'source', id: 's2' } }],
    }
    const g = groupSources(meta)
    expect(g).toHaveLength(1)
    expect(g[0].claimCount).toBe(1)
    expect(codeLinesOf({ id: 's', kind: 'code', freshness: 'current', passage: 'a\nb\nc\nd\ne\nf\ng\n', note: '(lines 4-5)' })).toEqual({ from: 4, to: 5, text: 'd\ne' })
    expect(describeVersionChange({ first: false, added: 2, removed: 1 })).toBe('+2 −1 lines')
    expect(commentChanges([{ id: 'a', text: 'one' }], 'uno\n\ntwo')).toEqual({ edit: [{ id: 'a', text: 'uno' }], add: ['two'], remove: [] })
    expect(sectionUnderCursor([{ heading: 'A', level: 1 }], '# A\ntext', { start: 6 })).toEqual({ heading: 'A', level: 1 })
  })
})

describe('turn explain and session text', () => {
  it('lists only the layers that fired, once, and names nodes in words', () => {
    const chain = buildWhyChain([{ layer: 'execution', fired: true, reason: 'ran' }, { layer: 'execution', fired: true, reason: 'again' }, { layer: 'recovery', fired: false, reason: 'no' }])
    expect(chain).toEqual([{ layer: 'execution', reason: 'ran' }])
    expect(nodeDisplayName('gather_evidence')).toBe('Gathering evidence')
    expect(verificationHealthLabel({ strength: 0.9, feasibility: 0.8 })).toBe('High confidence')
    const e = createTurnExplainer({ summarizeSettledToolStep: (t) => `did ${t}`, lowerConfidenceSourceLines: () => [] })
    expect(e.explainSteps({ toolSteps: [{ tool: 'read_file', input: {}, summary: 's' }] })).toEqual(['1. did read_file'])
    expect(e.explainCommand('/plan graph', {})).toBeUndefined()
    expect(e.explainWhy({ harnessSkipped: true })[0]).toContain('fast path')
  })
  it('formats status, cost, undo and transcript text', () => {
    expect(formatUndoLogListing([])).toBe('No undo-log entries yet — nothing to revert.')
    expect(formatCostSummary({ session: { inputTokens: 0, outputTokens: 0 }, backend: 'proxy' })).toBe('No usage yet this session.')
    expect(formatTranscriptMarkdown([], '<!-- ai -->')).toBe('')
    expect(formatTranscriptMarkdown([{ role: 'user', content: 'hi' }], '<!-- ai -->')).toBe('<!-- ai -->\n\n**You:** hi')
    expect(formatMemoryStatus({ mode: 'auto', off: false, budgetedRender: true, budgetChars: 10, storeChars: 1, liveFacts: 1, pending: 0, flaggedPending: 0, retired: 0, auditEnabled: false, auditEntries: 0 })).toContain('Writes: on')
  })
})

import { describe, expect, it } from 'vitest'
import { createSessionState } from './session-handlers'
import { createCliHandlers, type CliHandlerPorts } from './cli-handlers'

function setup(over: Partial<CliHandlerPorts> = {}, assistantOver: Record<string, unknown> = {}) {
  const said: string[] = []
  const calls: string[] = []
  const session = createSessionState()
  const fn = (name: string, value: unknown = undefined) => async (...args: unknown[]) => {
    calls.push(`${name}(${args.join(',')})`)
    return value
  }
  const assistant: any = {
    clearSession: fn('clearSession'),
    clearCheckpoint: fn('clearCheckpoint', { cleared: false }),
    getCheckpointStatus: fn('getCheckpointStatus', { present: false, failedResumeAttempts: 0 }),
    getTranscript: fn('getTranscript', [{}, {}]),
    listUndoLogEntries: fn('listUndoLogEntries', []),
    undoLastTurn: fn('undoLastTurn', { undone: true }),
    stageUndoAction: fn('stageUndoAction', { status: 'ok', reason: 'r', pendingActionId: 'p1' }),
    getMemorySummary: fn('getMemorySummary', 'sum'),
    listSessionDigests: fn('listSessionDigests', []),
    getMemoryStatus: fn('getMemoryStatus', 'st'),
    exportMemory: fn('exportMemory', { m: 1 }),
    getGoalGraphState: fn('getGoalGraphState', 'gg'),
    getSpendState: fn('getSpendState', { cumulativeInputTokens: 1, cumulativeOutputTokens: 2, cumulativeCostUsd: 3 }),
    sketchPlan: fn('sketchPlan', { reply: 'sketch', usage: { in: 1 } }),
    getActiveProject: () => '/ws',
    searchTranscript: fn('searchTranscript', ['hit']),
    ...assistantOver,
  }
  const handled: string[] = []
  const written: Record<string, string> = {}
  const ports: CliHandlerPorts = {
    session,
    say: (t) => void said.push(t),
    assistant: () => assistant,
    driver: { handleTurn: async (m, ok, id) => void handled.push(`turn:${m}:${ok}:${id}`), handlePlanApprovalCommand: async (s) => void handled.push(`approval:${s}`), printPlanApproval: () => void handled.push('print') },
    planLinePrefix: '@@',
    helpText: () => 'HELP',
    explain: { why: () => ['w'], layers: () => ['l'], sources: () => ['s'], steps: () => ['t'], plan: (g) => ['plan', String(g)] },
    clearApprovalMemory: () => void handled.push('forget'),
    askYesNo: async () => true,
    sessionId: 'cli',
    priceUsage: (u) => ({ priced: u }),
    planGraph: { enabled: () => true, nodes: async () => undefined, render: () => ({ ok: false, message: 'm' }), terminal: () => ({ cols: 80, color: false }) },
    status: { format: (i) => `status ${i.transcriptLength} ${i.planActive}` },
    spendCap: { limits: () => ({}), format: () => 'cap' },
    cost: { format: (i) => `cost ${i.session.costUsd}` },
    exports: {
      cwd: () => '/cwd',
      resolvePath: (c, n) => `${c}/${n}`,
      defaultTranscriptName: () => 't.md',
      defaultMemoryName: () => 'm.json',
      formatTranscript: (t) => `T${t.length}`,
      formatMemory: () => 'M',
      writeFile: async (p, c) => void (written[p] = c),
      errorMessage: (e) => String(e),
    },
    undo: { stagedRevertNote: (ok) => (ok ? 'yes' : 'no'), plan: () => ({ nothingToUndo: false }), parseAction: (args) => (args.length ? { kind: 'stage', id: args[0] } : { kind: 'list' }), formatListing: () => 'LIST' },
    memory: { auditLogEnabled: () => true, formatStatus: (s) => `S:${s}`, formatSummary: (s) => `Y:${s}`, format: { pendingOutcome: () => '', events: () => '', history: () => '', status: () => '', archive: () => '' } },
    search: { format: (h, q) => `${h}:${q}` },
    goals: { format: (s) => `G:${s}` },
    doctor: {
      backend: () => 'proxy', proxyUrl: () => 'u', claudePath: () => 'claude', workspaceRoot: () => '/w', enableShell: () => undefined, enableWeb: () => true,
      checkProxy: async () => ({ label: 'proxy', ok: true }), checkClaudeCli: async () => ({ label: 'cli', ok: true }), checkWorkspaceRoot: async () => ({ label: 'ws', ok: true }),
      checkDataDir: async () => ({ label: 'dir', ok: true }), checkMemory: () => [], format: (c) => c.map((x) => x.label).join('|'),
    },
    config: {} as any,
    layers: {} as any,
    model: { current: () => undefined, defaultNote: 'default' },
    project: { parse: (_a, cur) => ({ kind: 'show', message: `at ${cur}` }) },
    email: async () => 'MAIL',
    ...over,
  }
  return { table: createCliHandlers(ports), said, calls, handled, written, session }
}

describe('cli handlers', () => {
  it('lists the commands in the surface order', () => {
    expect(Object.keys(setup().table)).toEqual(['/why', '/layers', '/sources', '/steps', '/plan', '/help', '/clear', '/new', '/status', '/export', '/undo', '/undo-action', '/memory', '/search', '/goals', '/model', '/project', '/email', '/cost', '/doctor', '/config', '/checkpoint'])
  })

  it('words help, explainers, search, goals, email and project', async () => {
    const t = setup()
    await t.table['/help']!([])
    await t.table['/why']!([])
    await t.table['/search']!(['a', 'b'])
    await t.table['/goals']!([])
    await t.table['/email']!([])
    await t.table['/project']!([])
    expect(t.said).toEqual(['\nHELP\n', explainBlockOf('w'), '\nhit:a b\n', '\nG:gg\n', 'MAIL', '\nat /ws\n'])
  })

  it('clears the session and the approval memory', async () => {
    const t = setup()
    await t.table['/clear']!([])
    expect(t.calls).toEqual(['clearSession(cli)'])
    expect(t.handled).toEqual(['forget'])
    expect(t.said).toEqual(['\n✓ Started a fresh conversation.\n'])
  })

  it('exports the transcript to the resolved path and reports a failed write', async () => {
    const t = setup()
    await t.table['/export']!([])
    expect(t.written).toEqual({ '/cwd/t.md': 'T2' })
    const f = setup({ exports: { cwd: () => '/c', resolvePath: (c: string, n: string) => `${c}/${n}`, defaultTranscriptName: () => 'x', defaultMemoryName: () => 'y', formatTranscript: () => '', formatMemory: () => '', writeFile: async () => { throw new Error('no') }, errorMessage: () => 'disk' } })
    await f.table['/export']!([])
    expect(f.said[0]).toContain('disk')
  })

  it('says nothing to export for an empty transcript', async () => {
    const t = setup({}, { getTranscript: async () => [] })
    await t.table['/export']!([])
    expect(t.said).toEqual(['\nNothing to export yet.\n'])
  })

  it('stages a revert, asks once and hands the answer to the turn driver', async () => {
    const t = setup()
    await t.table['/undo-action']!(['id1'])
    expect(t.handled).toEqual(['turn::true:p1'])
    expect(t.session.lastNoTraceReason).toBe('yes')
  })

  it('runs the proxy probes for the proxy backend only, then the informational lines', async () => {
    const t = setup()
    await t.table['/doctor']!([])
    expect(t.said[0]).toBe('\nproxy|ws|dir|llmBackend: proxy|enableShell: false, enableWeb: true|provider keys stored: plaintext in config.json (no OS keychain integration)\n')
    const c = setup({ doctor: { backend: () => 'claude-cli', proxyUrl: () => '', claudePath: () => 'claude', workspaceRoot: () => '/w', enableShell: () => true, enableWeb: () => false, checkProxy: async () => ({ label: 'proxy', ok: true }), checkClaudeCli: async () => ({ label: 'cli', ok: true }), checkWorkspaceRoot: async () => ({ label: 'ws', ok: true }), checkDataDir: async () => ({ label: 'dir', ok: true }), checkMemory: () => [], format: (x: any[]) => x.map((y) => y.label).join('|') } })
    await c.table['/doctor']!([])
    expect(c.said[0]).toContain('cli|ws|dir')
    expect(c.said[0]).not.toContain('proxy|')
  })

  it('shows the cap line only when a limit is set and prices a sketch', async () => {
    const t = setup({ spendCap: { limits: () => ({ sessionCallLimit: 3 }), format: () => 'cap' }, status: { format: (i) => `status ${i.spendCapLine}` } })
    await t.table['/status']!([])
    expect(t.said).toEqual(['\nstatus cap\n'])
    const u = setup()
    await u.table['/plan']!(['sketch', 'do it'])
    expect(u.session.lastTurnUsage).toEqual({ priced: { in: 1 } })
  })
})

function explainBlockOf(line: string): string {
  return `\n${line}\n`
}

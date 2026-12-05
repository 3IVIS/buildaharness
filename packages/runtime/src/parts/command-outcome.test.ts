import { describe, it, expect, vi } from 'vitest'
import { answerChatCommand, explanationCommand, projectCommand, mountChatApp, type CommandPorts, type MountPorts } from './command-outcome'

function ports(over: Record<string, unknown> = {}) {
  const log: string[] = []
  const p = {
    clearComposer: () => log.push('clear'),
    answer: (c: string, l: string[]) => log.push(`answer ${c} | ${l.join(' / ')}`),
    isExplainCommand: (m: string) => ['/why', '/plan'].includes(m),
    hasPlanStatus: () => false,
    getGoalGraph: async () => { log.push('graph'); return { g: 1 } },
    explain: (m: string, g: unknown) => (m.trim() === '/why' ? ['because'] : g ? ['goals'] : null),
    activeProject: () => 'old',
    parseProject: (args: string[]) => (args[0] === 'clear' ? { kind: 'clear', message: 'cleared' } : args[0] ? { kind: 'set', message: `set ${args[0]}`, project: args[0] } : { kind: 'show', message: 'old' }),
    saveActiveProject: (x: string | undefined) => log.push(`save ${x}`),
    parseEmail: (a: string[]) => a.join(' '),
    formatEmail: (e: string) => [`email:${e}`],
    assistantReady: () => true,
    parseUndo: (a: string[]) => (a[0] ? { kind: 'one', id: a[0] } : { kind: 'list' }),
    listUndoLog: async () => 'a\nb',
    stageUndo: async (id: string) => (id === 'bad' ? { status: 'error' as const, message: 'no' } : { status: 'staged', reason: 'r', pendingActionId: 'p1' }),
    showApproval: (s: { pendingActionId: string }) => log.push(`approval ${s.pendingActionId}`),
    ...over,
  }
  return { p: p as unknown as CommandPorts<unknown, { kind: string; id?: string }, string, { status: string; reason?: string; pendingActionId?: string; message?: string }>, log }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('chat commands', () => {
  it('leaves an ordinary message alone', () => {
    const { p, log } = ports()
    expect(answerChatCommand('hello there', p as never)).toBe(false)
    expect(log).toEqual([])
  })
  it('answers /why from shared text and /plan from the goal graph only without a plan', async () => {
    const { p, log } = ports()
    expect(explanationCommand(' /why ', p as never)).toBe(true)
    await settle()
    expect(log).toEqual(['clear', 'answer /why | because'])
    const b = ports()
    explanationCommand('/plan', b.p as never)
    await settle()
    expect(b.log).toEqual(['clear', 'graph', 'answer /plan | goals'])
    const c = ports({ hasPlanStatus: () => true })
    explanationCommand('/plan', c.p as never)
    await settle()
    expect(c.log).toEqual(['clear'])
  })
  it('/project shows the answer first, then saves a choice or a clear, and only shows on no argument', () => {
    const a = ports(); projectCommand('/project blog', a.p as never)
    expect(a.log).toEqual(['clear', 'answer /project blog | set blog', 'save blog'])
    const b = ports(); projectCommand('/project clear', b.p as never); expect(b.log.at(-1)).toBe('save undefined')
    const c = ports(); projectCommand('/project', c.p as never); expect(c.log.some((l) => l.startsWith('save'))).toBe(false)
  })
  it('/email shows the shared wording', () => {
    const { p, log } = ports()
    expect(answerChatCommand('/email status now', p as never)).toBe(true)
    expect(log).toEqual(['clear', 'answer /email status now | email:status now'])
  })
  it('/undo-action lists, stages an approval, reports an error, or says the assistant is starting', async () => {
    const a = ports(); answerChatCommand('/undo-action', a.p as never); await settle()
    expect(a.log).toEqual(['clear', 'answer /undo-action | a / b'])
    const b = ports(); answerChatCommand('/undo-action x1', b.p as never); await settle()
    expect(b.log).toEqual(['clear', 'approval p1'])
    const c = ports(); answerChatCommand('/undo-action bad', c.p as never); await settle()
    expect(c.log.at(-1)).toBe('answer /undo-action bad | ✗ no')
    const d = ports({ assistantReady: () => false }); answerChatCommand('/undo-action', d.p as never)
    expect(d.log[1]).toContain('still starting up')
  })
})

describe('mountChatApp', () => {
  function mount(over: Record<string, unknown> = {}) {
    const log: string[] = []
    const p = {
      createConfigStore: async () => ({ load: async () => { log.push('load'); return { saved: 1 } } }),
      hasHost: () => true, readHostEnv: async () => { log.push('env') },
      resolve: () => ({ config: { c: 1 } }), cancelled: () => false,
      applyConfig: () => log.push('apply'), configProblem: () => undefined, showProblem: (t: string) => log.push(`problem ${t}`),
      buildAssistant: async () => { log.push('build'); return { a: 1 } }, setAssistant: () => log.push('set'),
      getTranscript: async () => ['t'], restoreEntries: () => ['e'], showStored: (e: string[]) => log.push(`stored ${e.length}`),
      planGraphEnabled: () => true, loadPlanGraph: async () => { log.push('plan') }, warn: (m: string) => log.push(`warn ${m}`),
      ...over,
    }
    return { p: p as unknown as MountPorts<object, unknown, { config: object }, object, string>, log }
  }
  it('runs the steps in order', async () => {
    const { p, log } = mount()
    await mountChatApp(p)
    expect(log).toEqual(['load', 'env', 'apply', 'build', 'set', 'stored 1', 'plan'])
  })
  it('warns and goes on when the host environment cannot be read or the transcript cannot be restored', async () => {
    const { p, log } = mount({ readHostEnv: async () => { throw new Error('x') }, getTranscript: async () => { throw new Error('y') } })
    await mountChatApp(p)
    expect(log.filter((l) => l.startsWith('warn')).length).toBe(2)
    expect(log).toContain('plan')
  })
  it('shows a configuration problem and builds nothing', async () => {
    const { p, log } = mount({ configProblem: () => 'limit' })
    await mountChatApp(p)
    expect(log).toEqual(['load', 'env', 'apply', 'problem limit'])
  })
  it('stops when cancelled before and after the build', async () => {
    const a = mount({ cancelled: () => true }); await mountChatApp(a.p); expect(a.log).toEqual(['load', 'env'])
    let n = 0
    const b = mount({ cancelled: () => ++n > 1 }); await mountChatApp(b.p); expect(b.log).toEqual(['load', 'env', 'apply', 'build'])
  })
  it('skips the plan graph when off and the host when absent', async () => {
    const { p, log } = mount({ planGraphEnabled: () => false, hasHost: () => false })
    await mountChatApp(p)
    expect(log).not.toContain('plan'); expect(log).not.toContain('env')
    void vi
  })
})

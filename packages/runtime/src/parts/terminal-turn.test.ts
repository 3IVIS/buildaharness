import { echoChatTurn, refreshStatusAndPlan } from './terminal-turn'

describe('echoChatTurn', () => {
  it('puts margins on both sides of the echoed line, then begins the turn', () => {
    const calls: string[] = []
    echoChatTurn({ pushTurnMargin: () => calls.push('margin'), pushEchoLine: (k, l) => calls.push(`echo:${k}:${l}`), beginTurn: () => calls.push('begin') }, 'hello')
    expect(calls).toEqual(['margin', 'echo::hello', 'margin', 'begin'])
  })
})

describe('refreshStatusAndPlan', () => {
  const make = (open: boolean, nodes: string[] | undefined) => {
    const calls: string[] = []
    return {
      calls,
      p: { indicators: async () => ['i'], setStatus: (i: string[]) => calls.push(`status:${i}`), planOpen: () => open, planNodes: async () => nodes, updatePlan: (n: string[]) => calls.push(`plan:${n}`) },
    }
  }

  it('sets the status and, with the plan open and nodes known, updates the plan', async () => {
    const { p, calls } = make(true, ['n'])
    await refreshStatusAndPlan(p)
    expect(calls).toEqual(['status:i', 'plan:n'])
  })

  it('leaves the plan alone when it is closed or has no nodes', async () => {
    const closed = make(false, ['n'])
    await refreshStatusAndPlan(closed.p)
    expect(closed.calls).toEqual(['status:i'])
    const none = make(true, undefined)
    await refreshStatusAndPlan(none.p)
    expect(none.calls).toEqual(['status:i'])
  })
})

import { describe, it, expect } from 'vitest'
import { runChatTurn, STARTING_UP_LINE, type RunTurnPorts, type ChatEntryDraft } from './chat-turn-run'

type Held = { id: string; content: string }
type Dec = { message: string; reason: string }
function setup(over: Partial<{ assistant: { turn: (m: string, o: any) => Promise<any> } | null; held: any }> = {}) {
  const log: string[] = []
  const entries: ChatEntryDraft[] = []
  const calls: any[] = []
  const assistant = 'assistant' in over ? over.assistant! : { turn: async (m: string, o: any) => { calls.push({ m, o }); o.onProgress('p'); o.onToken('t'); o.onToolStep('s'); return { text: 'hi', usage: 1 } } }
  const p: RunTurnPorts<any, any, string, string, Held, Dec, { a?: number }> = {
    assistant: () => assistant,
    startupProblem: () => undefined,
    sending: (m) => log.push(`sending ${m}`),
    setAbort: (a) => log.push(`abort ${a ? 'set' : 'null'}`),
    sessionId: () => 'sess',
    steeringChannel: () => 'chan',
    live: (a) => log.push(`live ${a.type}`),
    livePlanTasks: (x) => log.push(`tasks ${x}`),
    afterTurn: () => log.push('after'),
    present: (r, m, steps) => ({ draft: { kind: 'assistant', content: r.text, steps }, isReply: true }),
    onReply: () => log.push('reply'),
    classify: (e) => ({ message: `friendly ${(e as Error).message}`, retryable: false }),
    addEntry: (d) => entries.push(d),
    heldBack: () => over.held ?? { queuedMessages: [], declines: [], settings: null, steeringEnabled: false },
    clearQueuedMessages: () => log.push('clear queued'),
    clearQueuedSettings: () => log.push('clear settings'),
    recordDecline: (m, r) => log.push(`decline ${m}/${r}`),
    saveSettings: (s) => log.push(`save ${JSON.stringify(s)}`),
    drainSteering: () => log.push('drain'),
    now: () => 7,
    logError: () => log.push('logged'),
  }
  return { p, log, entries, calls }
}

describe('runChatTurn', () => {
  it('says so, with Retry fields, when there is no assistant', async () => {
    const { p, entries, log } = setup({ assistant: null })
    await runChatTurn(p, 'hello', { approved: false })
    expect(entries).toEqual([{ kind: 'error', content: STARTING_UP_LINE, retryable: true, retryMessage: 'hello', retryApproved: false, retryPendingActionId: undefined }])
    expect(log).toEqual([])
  })

  it('runs a turn: live state, callbacks, presented entry, reply, then the end', async () => {
    const { p, entries, log, calls } = setup()
    await runChatTurn(p, 'hello', { approved: true, pendingActionId: 'x' })
    expect(calls[0].o).toMatchObject({ sessionId: 'sess', approved: true, pendingActionId: 'x', steeringChannel: 'chan' })
    expect(entries).toEqual([{ kind: 'assistant', content: 'hi', steps: ['s'] }])
    expect(log).toEqual(['sending hello', 'abort set', 'live start', 'live progress', 'tasks p', 'live token', 'live step', 'after', 'reply', 'abort null', 'live end', 'clear settings'])
  })

  it('turns a failure into a retryable error entry and still ends the turn', async () => {
    const { p, entries, log } = setup({ assistant: { turn: async () => { throw new Error('boom') } } })
    await runChatTurn(p, 'hello', { approved: false })
    expect(entries).toEqual([{ kind: 'error', content: 'friendly boom', retryable: false, retryMessage: 'hello', retryApproved: false, retryPendingActionId: undefined }])
    expect(log).toContain('logged')
    expect(log.slice(-3)).toEqual(['abort null', 'live end', 'clear settings'])
  })

  it('releases what was held back after the reply, in order', async () => {
    const { p, entries, log } = setup({ held: { queuedMessages: [{ id: 'q1', content: 'later' }], declines: [{ message: 'm', reason: 'r' }], settings: { a: 1 }, steeringEnabled: true } })
    await runChatTurn(p, 'hello', { approved: false })
    expect(entries.map((e) => e.kind)).toEqual(['assistant', 'user'])
    expect(entries[1]).toEqual({ id: 'q1', kind: 'user', content: 'later' })
    expect(log.slice(-5)).toEqual(['clear queued', 'decline m/r', 'clear settings', 'save {"a":1}', 'drain'])
  })
})

import type { ILLMClient } from '../llm-client'
import { createWriteConnection, unansweredReply } from './write-connection'

const memory = (initial: Record<string, unknown> = {}) => {
  const data = new Map<string, unknown>(Object.entries(initial))
  return { data, getSetting: async (k: string) => data.get(k), setSetting: async (k: string, v: unknown) => { data.set(k, v) } }
}
type Perms = { spendCapUsd?: number; other?: number }
const fakeLlm = (fail?: string): ILLMClient => ({
  callChat: async () => { throw new Error(fail ?? 'unused') },
  callChatSync: async () => { if (fail) throw new Error(fail); return 'ok' },
  callChatStructured: async () => { throw new Error(fail ?? 'unused') },
  streamChat: async function* () { /* none */ },
}) as unknown as ILLMClient
const make = async (over: Record<string, unknown> = {}, store = memory()) => {
  let perms: Perms = {}
  const told: string[] = []
  const usage: unknown[] = []
  const conn = await createWriteConnection<Perms>({
    store, llm: fakeLlm(), backend: 'anthropic', defaults: { chat: 'chat-d', auto: 'auto-d' }, suggestions: ['a', 'b'], keys: { chat: 'k:chat', auto: 'k:auto', githubToken: 'k:gh' },
    loadPermissions: async () => perms, savePermissions: async (p: Perms) => { perms = p }, onChatModel: (m: string) => told.push(m), onUsage: (u: unknown) => usage.push(u), ...over,
  } as never)
  return { conn, store, told, usage, perms: () => perms }
}

describe('createWriteConnection', () => {
  it('starts at the defaults, or at what the writer saved', async () => {
    const fresh = await make()
    expect([fresh.conn.models.chat(), fresh.conn.models.auto()]).toEqual(['chat-d', 'auto-d'])
    const saved = await make({}, memory({ 'k:chat': 'my-chat', 'k:auto': '  ' }))
    expect([saved.conn.models.chat(), saved.conn.models.auto()]).toEqual(['my-chat', 'auto-d'])
  })

  it('saves a chosen model (trimmed, an empty one ignored) and tells the chat about it', async () => {
    const { conn, store, told } = await make()
    await conn.models.setChat('  new-chat ')
    await conn.models.setChat('   ')
    await conn.models.setAuto('new-auto')
    expect([conn.models.chat(), conn.models.auto()]).toEqual(['new-chat', 'new-auto'])
    expect(store.data.get('k:chat')).toBe('new-chat')
    expect(store.data.get('k:auto')).toBe('new-auto')
    expect(told).toEqual(['new-chat'])
  })

  it('keeps the GitHub token only when asked to, and the saved one wins over the host\'s', async () => {
    const host = await make({ githubToken: 'host-token' })
    expect(host.conn.githubToken()).toBe('host-token')
    expect(host.conn.setGithubToken).toBeUndefined()
    const kept = await make({ githubToken: 'host-token', keepGithubToken: true }, memory({ 'k:gh': ' saved ' }))
    expect(kept.conn.githubToken()).toBe('saved')
    await kept.conn.setGithubToken!(' other ')
    expect(kept.conn.githubToken()).toBe('other')
    expect(kept.store.data.get('k:gh')).toBe('other')
    await kept.conn.setGithubToken!(undefined)
    expect(kept.conn.githubToken()).toBeUndefined()
    expect(kept.store.data.get('k:gh')).toBe('')
  })

  it('takes the cap from the permissions, and a new cap applies at once', async () => {
    const { conn, perms } = await make()
    await conn.permissions.set({ spendCapUsd: 5, other: 1 })
    expect(perms()).toEqual({ spendCapUsd: 5, other: 1 })
    expect(await conn.permissions.get()).toEqual({ spendCapUsd: 5, other: 1 })
  })

  it('remembers the model\'s last error until cleared', async () => {
    const { conn } = await make({ llm: fakeLlm('rate limited') })
    await expect(conn.llm.callChatSync([{ role: 'user', content: 'x' }])).rejects.toThrow('rate limited')
    expect(conn.modelError()).toBe('rate limited')
    conn.clearModelError()
    expect(conn.modelError()).toBeUndefined()
  })

  it('tells the usage of each counted call, and lists spend by kind, biggest first', async () => {
    const { conn, usage } = await make()
    await conn.meter.record({ inputTokens: 1000, outputTokens: 100 }, 'chat', 'claude-sonnet-4-5')
    expect(usage[0]).toMatchObject({ backend: 'anthropic', callType: 'chat', model: 'claude-sonnet-4-5', inputTokens: 1000 })
    expect(conn.spend.snapshot().calls).toBe(1)
    expect(conn.spendByType().map((x) => x.id)).toEqual(['chat'])
    expect(conn.spentUsd()).toBe(conn.meter.spentUsd())
  })

  it('goes back to defaults after a wipe: nothing spent, no cap, default models and the host\'s token', async () => {
    const { conn, told } = await make({ githubToken: 'host', keepGithubToken: true })
    await conn.models.setChat('mine')
    await conn.models.setAuto('mine-auto')
    await conn.setGithubToken!('kept')
    await conn.permissions.set({ spendCapUsd: 3 })
    await conn.meter.record({ inputTokens: 10, outputTokens: 1 }, 'chat', 'claude-sonnet-4-5')
    conn.reset()
    expect([conn.models.chat(), conn.models.auto(), conn.githubToken()]).toEqual(['chat-d', 'auto-d', 'host'])
    expect(conn.spentUsd()).toBe(0)
    expect(told.at(-1)).toBe('chat-d')
  })
})

describe('unansweredReply', () => {
  it('says the model\'s error first, then the turn\'s reason, then that there was none', () => {
    expect(unansweredReply({ modelError: 'No key.', reason: 'other', hint: 'Try X.' })).toBe('I could not answer: No key. Try X.')
    expect(unansweredReply({ reason: 'stalled ', hint: 'Try X.' })).toBe('I could not answer: stalled. Try X.')
    expect(unansweredReply({ hint: 'Try X.' })).toBe('I could not answer, and the model gave no reason. Try X.')
  })
  it('adds no hint after a reason that already says what to do', () => {
    expect(unansweredReply({ reason: 'Fix it here.', hint: 'Try X.', advised: (why) => why === 'Fix it here.' })).toBe('I could not answer: Fix it here.')
  })
})

import { writeChatTurn, writeRecordTurn } from './write-connection'

describe('writeChatTurn', () => {
  const make = (result: { status: string; reply?: string | null; reason?: string }, modelError?: string) => {
    const log: string[] = []
    return {
      log,
      p: {
        setActive: async (id: string) => { log.push(`active:${id}`) }, chatModel: () => 'm', clearModelError: () => { log.push('clear') }, modelError: () => modelError, hint: 'Try X.',
        turn: async (_m: string, o: { signal?: AbortSignal; onToken?: unknown }) => { log.push(`turn:${Object.keys(o).join(',')}`); return result },
      },
    }
  }

  it('makes the article active, clears the last error, and returns the reply and the model', async () => {
    const { p, log } = make({ status: 'complete', reply: 'hello' })
    expect(await writeChatTurn(p, 'hi', 'a1')).toEqual({ reply: 'hello', model: 'm' })
    expect(log).toEqual(['active:a1', 'clear', 'turn:'])
  })

  it('passes the signal and the token callback only when given, and says Stopped for a cancelled turn', async () => {
    const { p, log } = make({ status: 'cancelled' })
    expect(await writeChatTurn(p, 'hi', undefined, { signal: new AbortController().signal, onToken: () => {} })).toEqual({ reply: 'Stopped.', model: 'm', stopped: true })
    expect(log).toEqual(['clear', 'turn:signal,onToken'])
  })

  it('says why a turn without a reply did not finish: the model\'s own error first', async () => {
    const a = make({ status: 'escalated', reply: null, reason: 'the reason' }, 'The key is wrong.')
    expect((await writeChatTurn(a.p, 'hi', 'a1')).reply).toBe('I could not answer: The key is wrong. Try X.')
    const b = make({ status: 'escalated', reply: null, reason: 'the reason' })
    expect((await writeChatTurn(b.p, 'hi', 'a1')).reply).toBe('I could not answer: the reason. Try X.')
  })
})

describe('writeRecordTurn', () => {
  const ports = (status: string | 'stopped') => ({ setActive: async () => {}, chatModel: () => 'm', record: async () => ({ status }), race: async (w: Promise<{ status: string }>) => (status === 'stopped' ? ('stopped' as const) : w) })

  it('is recorded when the note was captured or recording is off, and not otherwise', async () => {
    expect(await writeRecordTurn(ports('captured'), 'x', 'a1')).toEqual({ model: 'm', recorded: true })
    expect(await writeRecordTurn(ports('off'), 'x', 'a1')).toEqual({ model: 'm', recorded: true })
    expect(await writeRecordTurn(ports('failed'), 'x', 'a1')).toEqual({ model: 'm', recorded: false })
  })

  it('reports a stop', async () => {
    expect(await writeRecordTurn(ports('stopped'), 'x', undefined)).toEqual({ model: 'm', recorded: false, stopped: true })
  })
})

describe('a chat turn whose model call was refused', () => {
  it('says so to the page, which then writes no "no model call" line', async () => {
    let error: string | undefined
    const ports = {
      setActive: async () => {}, chatModel: () => 'm', clearModelError: () => { error = undefined }, modelError: () => error, hint: 'Try X.',
      turn: async () => { error = 'HTTP 401'; return { status: 'error', reply: null } },
    }
    expect(await writeChatTurn(ports, 'hi', undefined)).toEqual({ reply: 'I could not answer: HTTP 401. Try X.', model: 'm', failed: true })
    expect(await writeChatTurn({ ...ports, turn: async () => { error = 'HTTP 401'; throw new Error('x') } }, 'hi', undefined)).toMatchObject({ failed: true })
  })
})

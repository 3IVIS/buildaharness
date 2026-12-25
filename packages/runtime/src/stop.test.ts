import { describe, expect, it } from 'vitest'
import type { ChatOptions, ILLMClient } from './llm-client'
import { gateLlmClient, raceAbort, refuseAfterStop, stoppableLlmClient, TurnAbortedError, type AbortGate } from './stop'
import { LLMClient } from './llm-client'

/** A client whose calls never finish unless the test lets them; records the signal each call was given. */
function client(answer: Promise<string> = Promise.resolve('ok')) {
  const signals: (AbortSignal | undefined)[] = []
  const note = (o?: ChatOptions) => { signals.push(o?.signal) }
  const c: ILLMClient = {
    async *callChat(_m, o) { note(o); yield await answer },
    callChatSync: async (_m, o) => { note(o); return answer },
    callChatStructured: async (_m, _t, o) => { note(o); return { content: await answer, toolCalls: [] } as never },
  }
  return { c, signals }
}

describe('gateLlmClient', () => {
  it('passes through with no signal armed', () => {
    const { c } = client()
    const out = gateLlmClient(c, {}).callChatSync([])
    return expect(out).resolves.toBe('ok')
  })

  it('refuses a call once aborted, and discards a result that arrives after', async () => {
    const ac = new AbortController()
    const gate: AbortGate = { signal: ac.signal }
    let release!: (v: string) => void
    const { c, signals } = client(new Promise((r) => { release = r }))
    const running = gateLlmClient(c, gate).callChatSync([])
    ac.abort()
    release('late')
    await expect(running).rejects.toBeInstanceOf(TurnAbortedError)
    await expect(gateLlmClient(c, gate).callChatSync([])).rejects.toBeInstanceOf(TurnAbortedError)
    expect(signals).toHaveLength(1)
  })
})

describe('raceAbort and stoppableLlmClient', () => {
  it('stops waiting at once, also for a signal already aborted', async () => {
    const ac = new AbortController()
    const hung = raceAbort(new Promise(() => {}), ac.signal)
    ac.abort()
    await expect(hung).rejects.toBeInstanceOf(TurnAbortedError)
    await expect(raceAbort(Promise.resolve(1), ac.signal)).rejects.toBeInstanceOf(TurnAbortedError)
  })

  it('hands every call the signal and ends it on a backend that ignores it', async () => {
    const ac = new AbortController()
    const { c, signals } = client(new Promise(() => {}))
    const running = stoppableLlmClient(c, ac.signal).callChatSync([])
    ac.abort()
    await expect(running).rejects.toBeInstanceOf(TurnAbortedError)
    expect(signals).toEqual([ac.signal])
  })

  it('returns the client itself with no signal', () => {
    const { c } = client()
    expect(stoppableLlmClient(c)).toBe(c)
  })
})

describe('a stopped turn and the request in flight', () => {
  it('hands the turn\'s signal to the call, and reports the cut-off request as a stop', async () => {
    const gate: { signal?: AbortSignal } = {}
    const controller = new AbortController()
    gate.signal = controller.signal
    let seen: AbortSignal | undefined
    const client = gateLlmClient({
      callChat: async function* () {},
      callChatSync: async () => '',
      callChatStructured: (_m, _t, o) => new Promise((_resolve, reject) => { seen = o?.signal; o?.signal?.addEventListener('abort', () => reject(new Error('AbortError'))) }),
    }, gate)
    const work = client.callChatStructured([], [])
    controller.abort()
    await expect(work).rejects.toBeInstanceOf(TurnAbortedError)
    expect(seen).toBe(controller.signal)
  })
})

describe('the proxy client', () => {
  it('passes the signal to fetch', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const client = new LLMClient({ proxyUrl: 'http://x', authToken: 't', fetchImpl: (async (_u: unknown, init?: RequestInit) => { signals.push(init?.signal); return new Response(JSON.stringify({ content: [] })) }) as typeof fetch })
    const controller = new AbortController()
    await client.callChatStructured([{ role: 'user', content: 'hi' }], [], { signal: controller.signal })
    // fetch gets the request's own signal (it also aborts on a timeout), which follows the caller's.
    expect(signals[0]?.aborted).toBe(false)
    controller.abort()
    expect(signals[0]?.aborted).toBe(true)
  })
})

describe('no call is started after a stop', () => {
  const counting = () => {
    let calls = 0
    const c = { callChat: async function* () { calls++ }, callChatSync: async () => { calls++; return '' }, callChatStructured: async () => { calls++; return { content: '' } } } as unknown as ILLMClient
    return { c, calls: () => calls }
  }
  const drain = async (it: AsyncIterable<string>) => { for await (const _ of it) void _ }

  it('stoppableLlmClient and refuseAfterStop both refuse before the backend is reached', async () => {
    const ac = new AbortController()
    ac.abort()
    const { c, calls } = counting()
    for (const wrapped of [stoppableLlmClient(c, ac.signal), refuseAfterStop(c, { signal: ac.signal })]) {
      await expect(wrapped.callChatSync([])).rejects.toBeInstanceOf(TurnAbortedError)
      await expect(wrapped.callChatStructured([])).rejects.toBeInstanceOf(TurnAbortedError)
      await expect(drain(wrapped.callChat([]))).rejects.toBeInstanceOf(TurnAbortedError)
    }
    expect(calls()).toBe(0)
  })

  it('refuseAfterStop lets a call already running finish, and passes through with no signal', async () => {
    const gate: AbortGate = {}
    const ac = new AbortController()
    const { c, calls } = counting()
    const wrapped = refuseAfterStop(c, gate)
    await wrapped.callChatSync([])
    gate.signal = ac.signal
    const running = wrapped.callChatStructured([])
    ac.abort()
    await expect(running).resolves.toEqual({ content: '' })
    expect(calls()).toBe(2)
  })
})

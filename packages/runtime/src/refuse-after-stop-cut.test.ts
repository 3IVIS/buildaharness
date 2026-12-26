import { describe, expect, it, vi } from 'vitest'
import { refuseAfterStop, TurnAbortedError, type AbortGate } from './stop'
import type { ILLMClient } from './llm-client'

const hanging = (seen: AbortSignal[]): ILLMClient => ({
  callChat: async function* () { /* none */ },
  callChatSync: () => new Promise<string>(() => undefined),
  callChatStructured: (_m, _t, o) => { seen.push(o!.signal!); return new Promise(() => undefined) },
})

describe('refuseAfterStop with cutAfterMs', () => {
  it('gives up a call that is still running after the stop, aborts its request and says so on the gate', async () => {
    vi.useFakeTimers()
    const stop = new AbortController()
    const gate: AbortGate = { signal: stop.signal }
    const seen: AbortSignal[] = []
    const call = refuseAfterStop(hanging(seen), gate, { cutAfterMs: 8000 }).callChatStructured([])
    const failed = expect(call).rejects.toBeInstanceOf(TurnAbortedError)
    stop.abort()
    await vi.advanceTimersByTimeAsync(7999)
    expect(seen[0].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await failed
    expect(seen[0].aborted).toBe(true)
    expect(gate.cut).toBe(true)
    vi.useRealTimers()
  })

  it('keeps the result of a call that finishes within the grace', async () => {
    const stop = new AbortController()
    const gate: AbortGate = { signal: stop.signal }
    let done: (v: { content: string }) => void = () => undefined
    const client = { ...hanging([]), callChatStructured: () => new Promise<{ content: string }>((r) => { done = r }) } as ILLMClient
    const call = refuseAfterStop(client, gate, { cutAfterMs: 8000 }).callChatStructured([])
    stop.abort()
    done({ content: 'ok' })
    await expect(call).resolves.toEqual({ content: 'ok' })
    expect(gate.cut).toBeUndefined()
  })
})

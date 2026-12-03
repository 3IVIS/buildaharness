import { describe, expect, it, vi } from 'vitest'
import { ClaudeHostClient, type ClaudeHost } from './claude-cli-host-client'

const user = [{ role: 'user' as const, content: 'hi' }]
const out = (text: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ result: text, ...extra })
const host = (over: Partial<ClaudeHost> = {}): ClaudeHost => ({ runPlain: vi.fn(async () => out('hello')), cancel: vi.fn(), newRequestId: () => 'id1', runWithTools: vi.fn(async () => ({ stdout: out('done') })), ...over })

describe('ClaudeHostClient', () => {
  it('passes the shared prompt and a blank model as null, reports usage', async () => {
    const h = host({ runPlain: vi.fn(async () => out('x', { usage: { input_tokens: 1, output_tokens: 2 } })) })
    const onUsage = vi.fn()
    expect(await new ClaudeHostClient({ host: h }).callChatSync([{ role: 'system', content: 'be brief' }, ...user], { model: ' ', onUsage })).toBe('x')
    expect(h.runPlain).toHaveBeenCalledWith({ systemPrompt: 'be brief', prompt: 'hi', model: null, requestId: null })
    expect(onUsage).toHaveBeenCalled()
  })
  it('a call with a signal carries an id and cancels on abort; an already aborted signal never starts', async () => {
    const ctl = new AbortController()
    let finish: (v: string) => void = () => undefined
    const h = host({ runPlain: vi.fn(() => new Promise<string>((r) => { finish = r })) })
    const p = new ClaudeHostClient({ host: h }).callChatSync(user, { signal: ctl.signal })
    ctl.abort()
    expect(h.cancel).toHaveBeenCalledWith('id1')
    finish(out('late'))
    await p
    await expect(new ClaudeHostClient({ host: h }).callChatSync(user, { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('strips a fence from structured output; refuses tools unless allowed', async () => {
    const h = host({ runPlain: vi.fn(async () => out('```json\n{"a":1}\n```')) })
    const c = new ClaudeHostClient({ host: h })
    expect(JSON.parse((await c.callChatStructured(user, undefined, { structuredOutput: true } as never)).content)).toEqual({ a: 1 })
    await expect(c.callChatStructured(user, [{ name: 't' } as never])).rejects.toThrow(/fileTools/)
  })
  it('a staged action becomes the app\'s response; otherwise the reply', async () => {
    const staged = host({ runWithTools: vi.fn(async () => ({ stdout: out(''), stagedAction: '{"id":"p1"}' })) })
    const c = new ClaudeHostClient({ host: staged, fileTools: true, stagedResponse: (j) => ({ content: '', toolCalls: [{ id: JSON.parse(j).id, name: '__s', input: {} }] }) })
    expect((await c.callChatStructured(user, [{ name: 't' } as never])).toolCalls?.[0].id).toBe('p1')
    expect((await new ClaudeHostClient({ host: host(), fileTools: true }).callChatStructured(user, [{ name: 't' } as never])).content).toBe('done')
  })
})

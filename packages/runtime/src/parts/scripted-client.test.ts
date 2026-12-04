import { describe, expect, it } from 'vitest'
import { createScriptedClient } from './scripted-client'

const msgs = (system: string) => [{ role: 'system' as const, content: system }, { role: 'user' as const, content: 'hi' }]
const PORTS = { sideCalls: [['SIDE', '{"ok":true}'] as [string, string]], intercept: (m: { content: string }[]) => (m[0].content.includes('INTERCEPT') ? 'own' : undefined), name: 'scripted' }

describe('scripted client', () => {
  it('answers by intercept, then side call, then the script in order', async () => {
    const c = createScriptedClient({ responses: ['a', { content: 'b' }] }, PORTS)
    expect((await c.callChatStructured(msgs('INTERCEPT'))).content).toBe('own')
    expect((await c.callChatStructured(msgs('SIDE'))).content).toBe('{"ok":true}')
    expect((await c.callChatStructured(msgs('x'))).content).toBe('a')
    expect((await c.callChatStructured(msgs('x'))).content).toBe('b')
    await expect(c.callChatStructured(msgs('x'))).rejects.toThrow('scripted: no scripted response for tool-loop call #3 (scripted 2)')
  })
  it('lets a script override a default side call', async () => {
    const c = createScriptedClient({ sideResponses: [['SIDE', 'mine']] }, PORTS)
    expect((await c.callChatStructured(msgs('SIDE'))).content).toBe('mine')
  })
  it('streams its chunks, one empty chunk by default', async () => {
    expect(await createScriptedClient({}, PORTS).callChatSync(msgs('x'))).toBe('')
    expect(await createScriptedClient({ streamChunks: ['a', 'b'] }, PORTS).callChatSync(msgs('x'))).toBe('ab')
  })
})

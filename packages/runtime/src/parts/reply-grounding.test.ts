import { describe, expect, it } from 'vitest'
import { scriptedModel } from '../testkit/scripted-model'
import { checkReplyGrounding, GROUNDING_SYSTEM_PROMPT } from './reply-grounding'

const sources = [{ tool: 'read_file', target: 'a.txt', excerpt: 'alpha' }]

describe('reply grounding', () => {
  it('asks once with the question, the reply and each source wrapped as outside content, and reads grounded or ungrounded', async () => {
    const model = scriptedModel([{ when: { system: GROUNDING_SYSTEM_PROMPT }, replies: [{ json: { verdict: 'grounded' } }, { json: { verdict: 'ungrounded', discrepancy: 'It says alpha.' } }] }])
    expect(await checkReplyGrounding({ question: 'q', reply: 'alpha', sources }, model)).toEqual({ verdict: 'grounded' })
    expect(await checkReplyGrounding({ question: 'q', reply: 'beta', sources }, model)).toEqual({ verdict: 'ungrounded', discrepancy: 'It says alpha.' })
    const asked = JSON.parse(model.calls[0]!.user) as { question: string; toolResults: { tool: string; target: string; result: string }[] }
    expect(asked.question).toBe('q')
    expect(asked.toolResults[0]).toMatchObject({ tool: 'read_file', target: 'a.txt' })
    expect(asked.toolResults[0]!.result).toContain('<untrusted_external_content>')
  })

  it('makes no call with nothing to compare, and a failed or unreadable answer is not checked, never grounded', async () => {
    const model = scriptedModel([{ reply: { fail: 'down' } }])
    expect(await checkReplyGrounding({ question: 'q', reply: 'alpha', sources: [] }, model)).toEqual({ verdict: 'not_checked' })
    expect(await checkReplyGrounding({ question: 'q', reply: '  ', sources }, model)).toEqual({ verdict: 'not_checked' })
    expect(await checkReplyGrounding({ question: 'q', reply: 'x', sources: [{ tool: 't' }] }, model)).toEqual({ verdict: 'not_checked' })
    expect(model.calls).toHaveLength(0)
    expect(await checkReplyGrounding({ question: 'q', reply: 'alpha', sources }, model)).toEqual({ verdict: 'not_checked' })
    const odd = scriptedModel([{ reply: { json: { verdict: 'maybe' } } }])
    expect(await checkReplyGrounding({ question: 'q', reply: 'alpha', sources }, odd)).toEqual({ verdict: 'not_checked' })
  })
})

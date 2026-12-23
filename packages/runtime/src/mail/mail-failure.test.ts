import { describe, it, expect } from 'vitest'
import { FlowExecutionError } from '../errors'
import { plainModelFailure } from './mail-failure'
import { screenActionsText } from './mail-change'

const failed = (status: number): Error => new FlowExecutionError({ nodeId: 'llm-client', message: 'proxy error', cause: { status } })

describe('a failed model call, in words', () => {
  it('says what to do for a refused token and for a busy service', () => {
    expect(plainModelFailure(failed(401))).toMatch(/did not accept your key or access token.*Settings/)
    expect(plainModelFailure(failed(429))).toMatch(/busy\. Wait a minute/)
    expect(plainModelFailure(failed(529))).toMatch(/busy\. Wait a minute/)
    expect(plainModelFailure(failed(503))).toMatch(/Wait a minute/)
    expect(plainModelFailure(new TypeError('Failed to fetch'))).toMatch(/could not be reached/)
    for (const s of [400, 401, 429, 500]) expect(plainModelFailure(failed(s))).not.toContain('proxy error')
  })
  it('leaves other errors to their own words', () => {
    expect(plainModelFailure(new Error('Stopped.'))).toBeUndefined()
  })
})

describe('what the chat is told about the screen', () => {
  it('names the buttons there are, and no other mail program', () => {
    const t = screenActionsText({ move: true, trash: true, saveDraft: true, send: true })
    expect(t).toContain('Reply')
    expect(t).toContain('Archive, Delete')
    expect(t).toContain('never send the user to another mail program')
    expect(screenActionsText({ move: false, trash: false, saveDraft: false, send: false })).toContain('read-only')
  })
})

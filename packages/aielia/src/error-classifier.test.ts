import { describe, it, expect } from 'vitest'
import { classifyError, unreadMessage } from './error-classifier.js'

describe('classifyError', () => {
  it('does not call a filesystem ENOENT a missing Claude CLI', () => {
    const fsErr = Object.assign(new Error("ENOENT: no such file or directory, open '/x/y.json'"), { code: 'ENOENT', syscall: 'open' })
    expect(classifyError(fsErr).message).not.toContain('Claude CLI')
    const spawnErr = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT', syscall: 'spawn claude' })
    expect(classifyError(spawnErr).message).toContain('Claude CLI')
  })

  it('classifies ENOENT as "claude not found", not retryable', () => {
    const err = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })
    const result = classifyError(err)
    expect(result.message).toContain('Claude CLI')
    expect(result.retryable).toBe(false)
  })

  it('classifies a fetch-failure message as proxy-unreachable, retryable', () => {
    const result = classifyError(new Error('fetch failed'))
    expect(result.message).toContain('LLM proxy')
    expect(result.retryable).toBe(true)
  })

  it('points a refused proxy token at Settings in the apps and at the variable in the terminal, and offers Retry', () => {
    const err = Object.assign(new Error('unauthorized'), { name: 'FlowExecutionError', cause: { status: 401 } })
    expect(classifyError(err).message).toContain('Check it in Settings')
    expect(classifyError(err, 'proxy').retryable).toBe(true)
    expect(classifyError(err, 'proxy', 'terminal').message).toContain('ASSISTANT_PROXY_TOKEN')
  })

  it('classifies a 401 FlowExecutionError as a key problem for a direct-API backend, not a proxy-token problem', () => {
    // batch 87: llmBackend=anthropic with a fake apiKey previously surfaced the proxy token hint.
    const err = Object.assign(new Error('unauthorized'), { name: 'FlowExecutionError', cause: { status: 401 } })
    const result = classifyError(err, 'anthropic')
    expect(result.message).toContain('anthropic')
    expect(result.message).toContain('key')
    expect(result.message).not.toContain('token')
  })

  it('says a 429 is a busy or rate-limited service, not a proxy error', () => {
    const err = Object.assign(new Error('x'), { name: 'FlowExecutionError', cause: { status: 429 } })
    for (const backend of ['proxy', 'anthropic'] as const) {
      expect(classifyError(err, backend).message).toContain('rate limit')
      expect(classifyError(err, backend).retryable).toBe(true)
    }
  })

  it('folds an unrecognized Error message into the generic fallback instead of discarding it', () => {
    const result = classifyError(new Error('claude exited with code 1: rate limited, retry after 30s'))
    expect(result.message).toContain('Something went wrong')
    expect(result.message).toContain('rate limited, retry after 30s')
    expect(result.retryable).toBe(true)
  })

  it('truncates an overlong unrecognized message rather than dumping it whole', () => {
    const result = classifyError(new Error('x'.repeat(1000)))
    expect(result.message.length).toBeLessThan(500)
    expect(result.message).toContain('…')
  })

  it('falls back to the plain generic message when the thrown value has no message (e.g. a non-Error throw)', () => {
    const result = classifyError('a plain string throw')
    expect(result.message).toBe('Something went wrong. Try again in a moment.')
    expect(result.retryable).toBe(true)
  })
})

describe('unreadMessage', () => {
  it('names a refused key instead of calling the model busy, and ends with one period', () => {
    const refused = Object.assign(new Error('401'), { name: 'FlowExecutionError', cause: { status: 401 } })
    const said = unreadMessage(refused, 'openrouter')
    expect(said).toMatch(/did not accept your key\. Check it in Settings\.$/)
    expect(said).not.toMatch(/busy|\.\./)
    expect(unreadMessage(undefined)).toMatch(/did not answer/)
    expect(unreadMessage(new SyntaxError('Unexpected token'))).not.toMatch(/Unexpected token/)
  })
})

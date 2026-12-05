import { describe, it, expect, vi, afterEach } from 'vitest'
import { DEFAULT_ASK_MODE, normalizeAskMode, resolveAskMode } from './ask-mode-flag.js'

// Ported from adapter/tests/test_harness_q1_ask_question.py: structured questions are off unless switched on. The
// TypeScript harness reads no environment; this package resolves the global switch and passes it in as `askMode`.

describe('ask mode switch', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('is off by default', () => {
    expect(DEFAULT_ASK_MODE).toBe('disabled')
    expect(resolveAskMode({})).toBe('disabled')
    expect(normalizeAskMode('')).toBe('disabled')
  })

  it('reads ASSISTANT_ASK_MODE', () => {
    expect(resolveAskMode({ ASSISTANT_ASK_MODE: 'enabled' })).toBe('enabled')
    expect(resolveAskMode({ ASSISTANT_ASK_MODE: 'disabled' })).toBe('disabled')
  })

  it('an unrecognised value stays off and warns', () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(resolveAskMode({ ASSISTANT_ASK_MODE: 'nope' })).toBe('disabled')
    expect(warn).toHaveBeenCalledOnce()
  })
})

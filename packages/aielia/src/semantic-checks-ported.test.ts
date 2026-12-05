import { describe, it, expect } from 'vitest'
import type { ILLMClient, LLMStructuredResponse } from '@buildaharness/runtime'
import type { FailureModeEntry } from '@buildaharness/harness'
import { checkSemanticFailureMatch } from './failure-mode-matcher.js'
import { checkForContradictions } from './contradiction-checker.js'

// Ported from adapter/tests/test_semantic_checks.py: the cases failure-mode-matcher.test.ts and
// contradiction-checker.test.ts did not already assert.

function replying(content: string): ILLMClient {
  return {
    async *callChat() { yield '' },
    callChatSync: async () => '',
    callChatStructured: async (): Promise<LLMStructuredResponse> => ({ content }),
  }
}

const library: FailureModeEntry[] = [
  { id: 'tool-unavailable-cascade', failure_class: 'TOOL_UNAVAILABLE_CASCADE', symptoms: ['unavailable'], pattern_description: 'tools keep failing' },
]

describe('semantic failure match', () => {
  it('defaults the confidence when the model leaves it out', async () => {
    const llm = replying(JSON.stringify({ matched: true, failure_class: 'TOOL_UNAVAILABLE_CASCADE', matched_pattern: 'tool-unavailable-cascade' }))
    expect(await checkSemanticFailureMatch(['tools kept failing'], library, llm)).toEqual({
      failure_class: 'TOOL_UNAVAILABLE_CASCADE', matched_pattern: 'tool-unavailable-cascade', confidence: 0.5,
    })
  })

  it('rejects a pattern the library does not have', async () => {
    const llm = replying(JSON.stringify({ matched: true, failure_class: 'MADE_UP', matched_pattern: 'MADE_UP_PATTERN', confidence: 0.9 }))
    expect(await checkSemanticFailureMatch(['something went wrong'], library, llm)).toBeNull()
  })

  it('takes the failure class from the library entry, not from the model', async () => {
    const llm = replying(JSON.stringify({ matched: true, failure_class: 'MADE_UP', matched_pattern: 'tool-unavailable-cascade', confidence: 0.9 }))
    expect(await checkSemanticFailureMatch(['tools kept failing'], library, llm)).toEqual({
      failure_class: 'TOOL_UNAVAILABLE_CASCADE', matched_pattern: 'tool-unavailable-cascade', confidence: 0.9,
    })
  })
})

describe('semantic contradiction check', () => {
  it('returns nothing when the model finds none', async () => {
    const result = await checkForContradictions(
      [{ id: 'b1', statement: 'I live in Lyon' }], [{ id: 'b2', statement: 'I live in Paris' }], replying(JSON.stringify({ contradictions: [] })),
    )
    expect(result.contradictions).toEqual([])
  })
})

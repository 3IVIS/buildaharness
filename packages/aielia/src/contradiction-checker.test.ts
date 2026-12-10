import { describe, it, expect } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime'
import { checkForContradictions, semanticContradictionEnabled } from './contradiction-checker.js'

class StructuredOnlyLLMClient implements ILLMClient {
  calls = 0
  receivedMessages: ChatMessage[][] = []
  constructor(private readonly content: string) {}

  async *callChat(): AsyncIterable<string> {
    yield ''
  }

  async callChatSync(): Promise<string> {
    return ''
  }

  async callChatStructured(messages: ChatMessage[], _tools?: ToolDefinition[], _options?: ChatOptions): Promise<LLMStructuredResponse> {
    this.calls++
    this.receivedMessages.push(messages)
    return { content: this.content }
  }
}

class ThrowingLLMClient implements ILLMClient {
  async *callChat(): AsyncIterable<string> {
    yield ''
  }
  async callChatSync(): Promise<string> {
    return ''
  }
  async callChatStructured(): Promise<LLMStructuredResponse> {
    throw new Error('backend unreachable')
  }
}

describe('checkForContradictions', () => {
  it('drops malformed entries and invented belief ids instead of discarding the whole reply', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({
        contradictions: [
          null,
          { beliefIds: 'b1', description: 'ids not an array' },
          { beliefIds: ['b1', 'b2'] },
          { beliefIds: ['b1', 'ghost'], description: 'only one real id' },
          { beliefIds: ['b1', 'b2', 'ghost'], description: 'you live in Boston and Austin' },
        ],
        corroborations: [],
      }),
    )
    const result = await checkForContradictions(
      [{ id: 'b2', statement: 'the user lives in Austin' }],
      [{ id: 'b1', statement: 'the user lives in Boston' }],
      llm,
    )
    expect(result.contradictions).toEqual([{ beliefIds: ['b1', 'b2'], description: 'you live in Boston and Austin' }])
  })

  it('returns [] without calling the LLM when there are no new beliefs', async () => {
    const llm = new StructuredOnlyLLMClient('{"contradictions":[]}')
    const result = await checkForContradictions([], [{ id: 'b1', statement: 'the user lives in Boston' }], llm)
    expect(result).toEqual({ contradictions: [], corroborations: [] })
    expect(llm.calls).toBe(0)
  })

  it('returns [] without calling the LLM when every new belief is a task-completion trail record', async () => {
    const llm = new StructuredOnlyLLMClient('{"contradictions":[]}')
    const result = await checkForContradictions(
      [{ id: 'b2', statement: 'Completed: Define the Q3 redesign scope' }],
      [{ id: 'b1', statement: 'Completed: Kick off the redesign' }],
      llm,
    )
    expect(result).toEqual({ contradictions: [], corroborations: [] })
    expect(llm.calls).toBe(0)
  })

  it('calls the LLM and returns its findings when a new belief looks like a natural-language fact', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({ contradictions: [{ beliefIds: ['b1', 'b2'], description: 'Boston and Seattle cannot both be the user\'s home city.' }] }),
    )
    const result = await checkForContradictions(
      [{ id: 'b2', statement: 'the user lives in Seattle' }],
      [{ id: 'b1', statement: 'the user lives in Boston' }],
      llm,
    )
    expect(llm.calls).toBe(1)
    expect(result).toEqual({
      contradictions: [{ beliefIds: ['b1', 'b2'], description: 'Boston and Seattle cannot both be the user\'s home city.' }],
      corroborations: [],
    })
    // Both the new and existing beliefs are sent so the model can compare across the boundary.
    const [sentMessages] = llm.receivedMessages
    const userMessage = sentMessages.find((m) => m.role === 'user')?.content ?? ''
    expect(userMessage).toContain('Seattle')
    expect(userMessage).toContain('Boston')
  })

  it('strips leaked belief ids out of the description even if the model names them', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({
        contradictions: [
          {
            beliefIds: ['fact-respond-1-0', 'fact-respond-1-1'],
            description: 'fact-respond-1-0 states the person works as a nurse, while fact-respond-1-1 states they now work as a physical therapist.',
          },
        ],
      }),
    )
    const result = await checkForContradictions(
      [{ id: 'fact-respond-1-1', statement: 'the user works as a physical therapist' }],
      [{ id: 'fact-respond-1-0', statement: 'the user works as a nurse' }],
      llm,
    )
    expect(result.contradictions).toHaveLength(1)
    expect(result.contradictions[0].description).not.toContain('fact-respond-1-0')
    expect(result.contradictions[0].description).not.toContain('fact-respond-1-1')
    expect(result.contradictions[0].description).toContain('states the person works as a nurse')
  })

  it('returns [] on malformed JSON instead of throwing', async () => {
    const llm = new StructuredOnlyLLMClient('not json at all')
    const result = await checkForContradictions(
      [{ id: 'b2', statement: 'the user lives in Seattle' }],
      [{ id: 'b1', statement: 'the user lives in Boston' }],
      llm,
    )
    expect(result).toEqual({ contradictions: [], corroborations: [] })
  })

  it('returns [] when the LLM call itself throws', async () => {
    const llm = new ThrowingLLMClient()
    const result = await checkForContradictions(
      [{ id: 'b2', statement: 'the user lives in Seattle' }],
      [{ id: 'b1', statement: 'the user lives in Boston' }],
      llm,
    )
    expect(result).toEqual({ contradictions: [], corroborations: [] })
  })

  it('sends uncertainFacts/rejectedFacts pools to the LLM and returns a corroboration against an uncertain-pool entry', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({ contradictions: [], corroborations: [{ existingId: 'u1', newId: 'n1' }] }),
    )
    const result = await checkForContradictions(
      [{ id: 'n1', statement: "the user can't have dairy" }],
      [],
      llm,
      undefined,
      undefined,
      [{ id: 'u1', statement: 'the user might be lactose intolerant' }],
      [{ id: 'r1', statement: 'the user used to be vegetarian' }],
    )
    expect(result).toEqual({ contradictions: [], corroborations: [{ existingId: 'u1', newId: 'n1' }] })
    const [sentMessages] = llm.receivedMessages
    const userMessage = sentMessages.find((m) => m.role === 'user')?.content ?? ''
    expect(userMessage).toContain('lactose intolerant')
    expect(userMessage).toContain('used to be vegetarian')
  })

  // Phase 5 of the internal plan — multi-turn
  // corroboration/retraction fixtures for the entry-time check, modeled here as a single call
  // whose uncertainFacts pool represents "what an earlier turn already captured" (exactly how
  // memory-service.ts's recordFacts() calls this function each turn: previously-captured
  // medium/low-confidence facts are read back from the store and passed in as uncertainFacts).
  it('corroborates a paraphrased restatement of a hedged uncertain fact stated on an earlier turn', async () => {
    const llm = new StructuredOnlyLLMClient(JSON.stringify({ contradictions: [], corroborations: [{ existingId: 'u1', newId: 'n1' }] }))
    const result = await checkForContradictions(
      [{ id: 'n1', statement: "the user can't have dairy" }],
      [],
      llm,
      undefined,
      undefined,
      [{ id: 'u1', statement: 'the user might be lactose intolerant' }],
    )
    expect(result.corroborations).toEqual([{ existingId: 'u1', newId: 'n1' }])
    expect(result.contradictions).toEqual([])
  })

  it('does not corroborate an uncertain fact against a genuinely unrelated new statement', async () => {
    // The scripted LLM response is the ground truth here (this test proves the function passes
    // the model's judgment through unmodified, not that it invents its own similarity heuristic)
    // — an unrelated fact interposed between the original hedge and its eventual paraphrase must
    // not be mistaken for corroboration just because both entries exist in the same call.
    const llm = new StructuredOnlyLLMClient(JSON.stringify({ contradictions: [], corroborations: [] }))
    const result = await checkForContradictions(
      [{ id: 'n2', statement: 'the user lives in Denver' }],
      [],
      llm,
      undefined,
      undefined,
      [{ id: 'u1', statement: 'the user might be lactose intolerant' }],
    )
    expect(result).toEqual({ contradictions: [], corroborations: [] })
  })

  it('reports a contradiction against the uncertain pool as a retraction, distinguished only by which pool the matched id came from', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({
        contradictions: [{ beliefIds: ['u1', 'n3'], description: 'Vegetarian and eating steak regularly cannot both be true.' }],
        corroborations: [],
      }),
    )
    const result = await checkForContradictions(
      [{ id: 'n3', statement: 'the user eats steak all the time' }],
      [],
      llm,
      undefined,
      undefined,
      [{ id: 'u1', statement: 'the user might be vegetarian' }],
    )
    expect(result.contradictions).toHaveLength(1)
    expect(result.contradictions[0].beliefIds).toEqual(['u1', 'n3'])
    expect(result.corroborations).toEqual([])
  })

  it('drops a corroboration naming an id outside the known set rather than throwing', async () => {
    const llm = new StructuredOnlyLLMClient(
      JSON.stringify({ contradictions: [], corroborations: [{ existingId: 'not-a-real-id', newId: 'n1' }] }),
    )
    const result = await checkForContradictions(
      [{ id: 'n1', statement: 'the user lives in Denver' }],
      [],
      llm,
      undefined,
      undefined,
      [{ id: 'u1', statement: 'the user might live in Denver' }],
    )
    expect(result).toEqual({ contradictions: [], corroborations: [] })
  })
})

describe('semanticContradictionEnabled (AUDIT_SEMANTIC_CONTRADICTION gate — Phase A4)', () => {
  it('defaults ON when the flag is unset or empty', () => {
    expect(semanticContradictionEnabled({})).toBe(true)
    expect(semanticContradictionEnabled({ AUDIT_SEMANTIC_CONTRADICTION: '' })).toBe(true)
    expect(semanticContradictionEnabled({ AUDIT_SEMANTIC_CONTRADICTION: '  ' })).toBe(true)
  })

  it('stays ON for truthy values', () => {
    for (const v of ['1', 'true', 'on', 'yes', 'enabled', 'anything-else']) {
      expect(semanticContradictionEnabled({ AUDIT_SEMANTIC_CONTRADICTION: v }), v).toBe(true)
    }
  })

  it('turns OFF only for an explicit falsy value', () => {
    for (const v of ['0', 'false', 'off', 'no', 'disabled', 'DISABLED', ' Off ']) {
      expect(semanticContradictionEnabled({ AUDIT_SEMANTIC_CONTRADICTION: v }), v).toBe(false)
    }
  })

  it('when OFF, the contradictionOff arm skips the checkForContradictions LLM call entirely', async () => {
    // The harness-bridge wiring gates the whole `contradictionChecker` hook on this helper, so an
    // OFF value means the LLM call site is never reached and only the harness's always-on lexical
    // pass runs. Proven here at the unit boundary: the helper is the single decision point.
    const llm = new StructuredOnlyLLMClient('{"contradictions":[]}')
    const beliefs = [{ id: 'b2', statement: 'the user lives in Seattle' }]
    const existing = [{ id: 'b1', statement: 'the user lives in Boston' }]

    if (semanticContradictionEnabled({ AUDIT_SEMANTIC_CONTRADICTION: '0' })) {
      await checkForContradictions(beliefs, existing, llm)
    }
    expect(llm.calls).toBe(0)

    if (semanticContradictionEnabled({})) {
      await checkForContradictions(beliefs, existing, llm)
    }
    expect(llm.calls).toBe(1)
  })
})

describe('AUDIT_SEMANTIC_CONTRADICTION_SEVERITY', () => {
  const reply = (severity: string) =>
    JSON.stringify({ contradictions: [{ beliefIds: ['b1', 'b2'], description: 'Boston and Seattle cannot both be home.', severity }] })
  const args = [
    [{ id: 'b2', statement: 'the user lives in Seattle' }],
    [{ id: 'b1', statement: 'the user lives in Boston' }],
  ] as const
  const withFlag = async <T>(value: string | undefined, fn: () => Promise<T>): Promise<T> => {
    const prior = process.env.AUDIT_SEMANTIC_CONTRADICTION_SEVERITY
    if (value === undefined) delete process.env.AUDIT_SEMANTIC_CONTRADICTION_SEVERITY
    else process.env.AUDIT_SEMANTIC_CONTRADICTION_SEVERITY = value
    try {
      return await fn()
    } finally {
      if (prior === undefined) delete process.env.AUDIT_SEMANTIC_CONTRADICTION_SEVERITY
      else process.env.AUDIT_SEMANTIC_CONTRADICTION_SEVERITY = prior
    }
  }

  it('off (default): a HIGH grade from the model is ignored, so the contradiction records as MEDIUM', async () => {
    const result = await withFlag(undefined, () => checkForContradictions([...args[0]], [...args[1]], new StructuredOnlyLLMClient(reply('HIGH'))))
    expect(result.contradictions[0]).not.toHaveProperty('severity')
  })

  it('on: HIGH is passed on', async () => {
    const result = await withFlag('on', () => checkForContradictions([...args[0]], [...args[1]], new StructuredOnlyLLMClient(reply('HIGH'))))
    expect(result.contradictions[0].severity).toBe('HIGH')
  })

  it('on: MEDIUM, missing and unknown grades (SYSTEM_BREAKING, LOW) never escalate', async () => {
    for (const grade of ['MEDIUM', 'SYSTEM_BREAKING', 'LOW', 'banana']) {
      const result = await withFlag('on', () => checkForContradictions([...args[0]], [...args[1]], new StructuredOnlyLLMClient(reply(grade))))
      expect(result.contradictions[0]).not.toHaveProperty('severity')
    }
  })
})

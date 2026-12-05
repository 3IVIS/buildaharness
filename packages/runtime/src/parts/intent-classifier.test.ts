import { describe, expect, it } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { TurnAbortedError } from '../stop'
import { buildIntentPrompt, classifyIntent, failSafeRisk, hasDependencyCycle, readIndexList, readOneOf, readTrimmedStrings, sanitizeTaskDependencies, toTaskRiskLevel, failSafeJudgements, judgementSchema, readJudgements, type JudgementSpec } from './intent-classifier'

const client = (answer: string | Error, seen: ChatMessage[][] = []): ILLMClient => ({
  async *callChat() { yield '' },
  async callChatSync() { return '' },
  async callChatStructured(messages): Promise<LLMStructuredResponse> {
    seen.push(messages)
    if (answer instanceof Error) throw answer
    return { content: answer }
  },
})

interface Verdict { risk: 'LOW' | 'HIGH' | 'UNKNOWN'; reason: string }
const failSafe = (cause?: unknown): Verdict => ({ risk: 'UNKNOWN', reason: cause === undefined ? 'unknown' : `unknown: ${(cause as Error).message}` })
const read = (parsed: unknown): Verdict | null => {
  const p = parsed as { risk?: unknown }
  return p.risk === 'LOW' || p.risk === 'HIGH' ? { risk: p.risk, reason: 'asked' } : null
}
const ask = (answer: string | Error, extra: Partial<Parameters<typeof classifyIntent<Verdict>>[0]> = {}) =>
  classifyIntent<Verdict>({ client: client(answer), message: 'hello', system: 'SYS', schema: { type: 'object' }, read, failSafe, ...extra })

describe('classifyIntent', () => {
  it('returns what read makes of the answer, and sends the prompt, the message and the schema', async () => {
    const seen: ChatMessage[][] = []
    const out = await classifyIntent<Verdict>({ client: client('{"risk":"HIGH"}', seen), message: 'delete it', system: () => buildIntentPrompt('SYS', 'ctx', ' a', ' b'), schema: () => ({ type: 'object' }), read, failSafe })
    expect(out).toEqual({ risk: 'HIGH', reason: 'asked' })
    expect(seen[0]).toEqual([{ role: 'system', content: 'SYS\n\nctx a b' }, { role: 'user', content: 'delete it' }])
  })
  it('gives the safe answer for a failed call, an unparseable reply, a rejected shape and a throwing builder', async () => {
    expect((await ask(new Error('down'))).risk).toBe('UNKNOWN')
    expect(await ask(new Error('down'))).toEqual({ risk: 'UNKNOWN', reason: 'unknown: down' })
    expect((await ask('no json here')).risk).toBe('UNKNOWN')
    expect(await ask('{"risk":"MAYBE"}')).toEqual({ risk: 'UNKNOWN', reason: 'unknown' })
    expect(await ask('null')).toEqual(expect.objectContaining({ risk: 'UNKNOWN' }))
    expect(await ask('{"risk":"LOW"}', { system: () => { throw new Error('bad prompt') } })).toEqual({ risk: 'UNKNOWN', reason: 'unknown: bad prompt' })
  })
  it('lets a stop through instead of answering', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(ask('{"risk":"LOW"}', { signal: stop.signal })).rejects.toBeInstanceOf(TurnAbortedError)
  })
})

describe('risk helpers', () => {
  it('maps an unknown risk to the highest task level', () => {
    expect((['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'] as const).map(toTaskRiskLevel)).toEqual(['LOW', 'MEDIUM', 'HIGH', 'HIGH'])
  })
  it('builds a failed classification that is unknown and needs approval, never low', () => {
    expect(failSafeRisk('Could not tell')).toEqual({ riskLevel: 'UNKNOWN', riskReason: 'Could not tell', requiresApproval: true })
    expect(failSafeRisk('Could not tell', new Error('boom')).riskReason).toBe('Could not tell (boom)')
    expect(failSafeRisk('Could not tell', 'x', () => 'explained').riskReason).toBe('Could not tell (explained)')
  })
})

describe('readers', () => {
  it('reads index lists, trimmed strings and enums tolerantly', () => {
    expect(readIndexList([1, 1, 0, 3, 9, 2.5, 'x', 2], 3)).toEqual([1, 3, 2])
    expect(readIndexList('no', 3)).toEqual([])
    expect(readTrimmedStrings([' a ', '', '  ', 4, 'b', 'c'], 2)).toEqual(['a', 'b'])
    expect(readTrimmedStrings(undefined, 2)).toEqual([])
    expect(readOneOf('some', ['none', 'some'] as const, 'none')).toBe('some')
    expect(readOneOf(3, ['none', 'some'] as const, 'none')).toBe('none')
  })
})

describe('task dependencies', () => {
  const t = (id: string, depends_on: string[] = []) => ({ id, depends_on })
  it('keeps the first of a repeated id and drops dangling and self references', () => {
    expect(sanitizeTaskDependencies([t('1', ['9', '1']), t('1'), t('2', ['2', '1', '1'])])).toEqual([t('1'), t('2', ['1'])])
  })
  it('falls back to the listed order on a cycle', () => {
    const cyclic = [t('a', ['b']), t('b', ['a'])]
    expect(hasDependencyCycle(cyclic)).toBe(true)
    expect(sanitizeTaskDependencies(cyclic)).toEqual([t('a'), t('b', ['a'])])
    expect(hasDependencyCycle([t('a'), t('b', ['a'])])).toBe(false)
  })
})

describe('records judgements and lenient required fields', () => {
  const specs: JudgementSpec[] = [
    {
      id: 'facts',
      kind: 'records',
      required: true,
      lenient: true,
      fields: [
        { id: 'text', type: 'string', required: true, strict: true, nonempty: true },
        { id: 'level', type: 'choice', choices: ['a', 'b'], required: true, strict: true },
        { id: 'note', type: 'string' },
      ],
    },
    { id: 'seen', kind: 'flag', required: true, lenient: true, fallback: true },
    { id: 'done', kind: 'flag', required: true },
  ]
  const ctx = { hasActivePlan: false, riskLevel: 'LOW' }

  it('puts the entry schema and the required lists in the answer schema', () => {
    expect(judgementSchema(specs)).toEqual({
      properties: {
        facts: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, level: { type: 'string', enum: ['a', 'b'] }, note: { type: 'string' } }, required: ['text', 'level'] } },
        seen: { type: 'boolean' },
        done: { type: 'boolean' },
      },
      required: ['facts', 'seen', 'done'],
    })
  })

  it('drops an unusable entry, keeps the rest, and checks a field that is not strict only when present', () => {
    const entries = [{ text: 'x', level: 'a' }, { text: '', level: 'a' }, { text: 'y', level: 'z' }, { level: 'a' }, { text: 'z', level: 'b', note: 4 }, { text: 'w', level: 'b', note: 'n' }, 7]
    expect(readJudgements({ facts: entries, done: true }, specs, ctx)).toEqual({ facts: [entries[0], entries[5]], seen: true, done: true })
  })

  it('a lenient field that is missing or malformed does not discard the answer, a strict one does', () => {
    expect(readJudgements({ facts: 'no', seen: 'yes', done: true }, specs, ctx)).toEqual({ facts: [], seen: true, done: true })
    expect(readJudgements({ facts: [], seen: false }, specs, ctx)).toBeNull()
  })

  it('the careful answer of a failed call has an empty list and the fallbacks', () => {
    expect(failSafeJudgements(specs)).toEqual({ facts: [], seen: true, done: false })
  })
})

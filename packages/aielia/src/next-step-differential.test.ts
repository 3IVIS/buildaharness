// Differential gate for the next-step modules and the scope/urgency classifier. The snapshots in
// __snapshots__/next-step-differential.test.ts.snap were taken from the code BEFORE the generic half moved into the shared
// parts (packages/runtime/src/parts/goal-next-step.ts and scope-urgency.ts); the same scenarios run against the app's wrappers
// afterwards and must give the same model requests, suggestions, context summaries and classifications. Fixed clock and ids;
// a scripted model. Flag handling (goalGraphSuggestMode) and the app's GoalGraphRecord / AssistantSource types stay in the app.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { ChatMessage, ILLMClient } from '@buildaharness/runtime'
import { proposeNextSteps, proposeTurnNextSteps, classifySuggestionPromotion, suggestionLanguage } from './next-step-proposer.js'
import { summarizeConversation, summarizeGoalGraph, summarizeSteps, buildNextStepContext } from './next-step-context.js'
import { classifyScopeUrgency, FAIL_SAFE_CLASSIFICATION } from './scope-urgency-classifier.js'
import type { GoalThread, GoalGraphRecord } from './goal-graph-store.js'
import type { AssistantSource } from './assistant-source.js'

const NOW = '2026-04-10T12:00:00.000Z'
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  let n = 0
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `id-${++n}` as `${string}-${string}-${string}-${string}-${string}`)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v === undefined ? null : v))

function recorder(answer: string | 'throw') {
  const requests: unknown[] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[], tools: unknown, options: Record<string, unknown> | undefined) {
      requests.push({ messages, tools, options: options ? { ...options, onUsage: typeof options.onUsage } : null })
      if (answer === 'throw') throw new Error('model down')
      return { content: answer }
    },
  }
  return { llm: llm as unknown as ILLMClient, requests }
}

const thread = (over: Partial<GoalThread> = {}): GoalThread => ({
  id: 'th-1', status: 'DONE', templateName: null, successCriteria: 'The login page works end to end', rationale: 'The user asked for a working login flow',
  tasks: [{ id: 't1', description: 'implement login form', depends_on: [], status: 'COMPLETE' }], mode: 'done', executingOnPlan: false, createdAt: NOW, updatedAt: NOW, ...over,
}) as GoalThread

const SUG = (over: Record<string, unknown> = {}) => ({ description: 'add tests', confidence: 'high', rationale: 'named pending', ...over })
const TRANSCRIPT: ChatMessage[] = [
  { role: 'user', content: 'Please fix the login page' }, { role: 'assistant', content: 'Done, the form works.' },
  { role: 'tool', content: 'ignored' } as ChatMessage, { role: 'user', content: '   ' }, { role: 'user', content: 'x'.repeat(600) }, { role: 'assistant', content: 'ok' },
]
const GRAPH = {
  threads: [
    thread({ id: 'a', status: 'ACTIVE', successCriteria: 'Active goal' }),
    thread({ id: 'b', status: 'DONE', successCriteria: 'Done goal', suggestions: [{ description: 'follow up one' }, { description: 'two' }, { description: 'three' }, { description: 'four' }] } as Partial<GoalThread>),
    thread({ id: 'c', status: 'ABANDONED', successCriteria: 'Gone' }),
    thread({ id: 'd', status: 'PAUSED', successCriteria: 'Paused', tasks: [{ id: 'x', description: 'live', depends_on: [], status: 'READY' }, { id: 'y', description: 'cancelled', depends_on: [], status: 'READY', cancelled: true }] } as unknown as Partial<GoalThread>),
  ],
} as unknown as GoalGraphRecord

describe('next steps differential: context', () => {
  it('summaries', () => {
    const sources = Array.from({ length: 14 }, (_, i) => ({ tool: 'read_file', path: `f${i}.ts` })) as AssistantSource[]
    expect(wire({
      conv: summarizeConversation(TRANSCRIPT),
      convDropsCurrent: summarizeConversation([...TRANSCRIPT, { role: 'user', content: 'now' }, { role: 'assistant', content: 'reply' }], { userMessage: 'now' }),
      convKeepsWhenNoMatch: summarizeConversation([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], { userMessage: 'zzz' }),
      goals: summarizeGoalGraph(GRAPH, 'b'),
      goalsNoFocus: summarizeGoalGraph(GRAPH),
      goalsNone: summarizeGoalGraph(undefined),
      steps: summarizeSteps(sources), stepsNone: summarizeSteps(undefined),
      built: buildNextStepContext({ transcript: TRANSCRIPT, currentExchange: { userMessage: 'x'.repeat(600) }, goalGraph: GRAPH, focusThreadId: 'a', sources }),
      builtEmpty: buildNextStepContext({}),
    })).toMatchSnapshot()
  })
})

describe('next steps differential: thread suggestions', () => {
  const big = buildNextStepContext({ transcript: TRANSCRIPT, goalGraph: GRAPH, focusThreadId: 'a', sources: [{ tool: 'read_file', path: 'a.ts' } as AssistantSource] })
  const cases: Record<string, { answer: string | 'throw'; ctx?: boolean }> = {
    'three kept with promotion': { answer: JSON.stringify({ suggestions: [SUG(), SUG({ description: 'm', confidence: 'medium' }), SUG({ description: 'l', confidence: 'low' }), SUG({ description: 'fourth' })] }) },
    'invalid dropped': { answer: JSON.stringify({ suggestions: [SUG({ description: '' }), SUG({ confidence: 'sure' }), { description: 'no rationale', confidence: 'low' }, 'junk', null, SUG()] }) },
    'with big picture': { answer: JSON.stringify({ suggestions: [SUG()] }), ctx: true },
    'not an array': { answer: JSON.stringify({ suggestions: 'none' }) },
    'garbage': { answer: 'nope' },
    'throws': { answer: 'throw' },
  }
  for (const [name, c] of Object.entries(cases)) {
    it(name, async () => {
      const { llm, requests } = recorder(c.answer)
      const usage: unknown[] = []
      const result = await proposeNextSteps(thread(), llm, 'enabled', 'm-1', (u) => usage.push(u), c.ctx ? big : undefined)
      expect(wire({ result, requests, usage })).toMatchSnapshot()
    })
  }
  it('gates: flag off and not DONE make no call', async () => {
    const { llm, requests } = recorder(JSON.stringify({ suggestions: [SUG()] }))
    const a = await proposeNextSteps(thread(), llm, 'disabled')
    const b = await proposeNextSteps(thread({ status: 'ACTIVE' }), llm, 'enabled')
    expect(wire({ a, b, calls: requests.length })).toMatchSnapshot()
  })
})

describe('next steps differential: turn-end options', () => {
  it('sorted, capped, turn-end addendum, reply clipped', async () => {
    const { llm, requests } = recorder(JSON.stringify({ suggestions: [SUG({ description: 'l', confidence: 'low' }), SUG({ description: 'm', confidence: 'medium' }), SUG({ description: 'h1' }), SUG({ description: 'h2' }), SUG({ description: 'h3' })] }))
    const result = await proposeTurnNextSteps({ userMessage: 'Please compare the options', reply: 'r'.repeat(2000) }, llm, 'enabled', undefined, undefined, buildNextStepContext({ transcript: TRANSCRIPT }))
    expect(wire({ result, requests })).toMatchSnapshot()
  })
  it('gates', async () => {
    const { llm, requests } = recorder(JSON.stringify({ suggestions: [SUG()] }))
    const out = [await proposeTurnNextSteps({ userMessage: 'a', reply: 'b' }, llm, 'disabled'), await proposeTurnNextSteps({ userMessage: ' ', reply: 'b' }, llm, 'enabled'), await proposeTurnNextSteps({ userMessage: 'a', reply: '' }, llm, 'enabled')]
    expect(wire({ out, calls: requests.length })).toMatchSnapshot()
  })
  it('failure is empty', async () => {
    expect(await proposeTurnNextSteps({ userMessage: 'a', reply: 'b' }, recorder('throw').llm, 'enabled')).toEqual([])
  })
  it('promotion and language', () => {
    expect(wire({
      p: (['high', 'medium', 'low'] as const).map(classifySuggestionPromotion),
      en: suggestionLanguage(['Can you fix the login for me please']), other: suggestionLanguage(['Bitte mach das']), one: suggestionLanguage(['the']), none: suggestionLanguage([]),
    })).toMatchSnapshot()
  })
})

describe('scope and urgency differential', () => {
  const cases: Record<string, string | 'throw'> = {
    'same task collapses to immediate': JSON.stringify({ scopeRelation: 'SAME_TASK', urgency: 'DEFERRED' }),
    'new goal deferred': JSON.stringify({ scopeRelation: 'NEW_GOAL', urgency: 'DEFERRED' }),
    'cancel immediate': JSON.stringify({ scopeRelation: 'CANCEL_CURRENT', urgency: 'IMMEDIATE' }),
    'new task immediate': JSON.stringify({ scopeRelation: 'SAME_GOAL_NEW_TASK', urgency: 'IMMEDIATE' }),
    'unknown enum': JSON.stringify({ scopeRelation: 'MAYBE', urgency: 'IMMEDIATE' }),
    'missing urgency': JSON.stringify({ scopeRelation: 'NEW_GOAL' }),
    'fenced': '```json\n{"scopeRelation":"NEW_GOAL","urgency":"IMMEDIATE"}\n```',
    'garbage': 'nope',
    'throws': 'throw',
  }
  for (const [name, answer] of Object.entries(cases)) {
    it(name, async () => {
      const { llm, requests } = recorder(answer)
      const usage: unknown[] = []
      const result = await classifyScopeUrgency('also add a footer', { currentGoalDescription: 'Build the page' }, llm, 'm-1', (u) => usage.push(u))
      expect(wire({ result, requests, usage })).toMatchSnapshot()
    })
  }
  it('null goal and the fail-safe constant', async () => {
    const { llm, requests } = recorder(JSON.stringify({ scopeRelation: 'NEW_GOAL', urgency: 'DEFERRED' }))
    const result = await classifyScopeUrgency('hi', { currentGoalDescription: null }, llm)
    expect(wire({ result, requests, failSafe: FAIL_SAFE_CLASSIFICATION })).toMatchSnapshot()
  })
})

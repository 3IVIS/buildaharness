// The shared packages used without Aielia: validate a flow, compile it for each framework, and run it with the client
// runtime against a scripted model. Run by the root `npm test`, so CI runs it. No network, no key, no spend.
//
// What runs is the flow in @buildaharness/runtime. The generated framework code is only generated here, not executed.
import { describe, expect, it } from 'vitest'
import { FlowSpec } from '@buildaharness/flow-spec'
import { createExecutionContext, FlowRuntime, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'
import { compileSpec, RUNTIMES } from '../../packages/compiler/src/index'
import flow from './flow.json'

/** Answers by which node is asking (its system prompt), and records what each node sent. */
function scriptedModel(urgency: 'high' | 'normal') {
  const asked: string[] = []
  async function* callChat(messages: ChatMessage[]) {
    const [system, user] = messages
    expect(user.content).toBe('The site is down.')
    if (system.content.startsWith('Rate')) {
      asked.push('rate')
      yield JSON.stringify({ urgency })
    } else if (system.content.includes('escalation')) {
      asked.push('escalate')
      yield 'Page the on-call engineer.'
    } else {
      asked.push('reply')
      yield 'Thank you, we are looking.'
    }
  }
  return { asked, client: { callChat } as unknown as ILLMClient }
}

describe('example flow: ticket triage', () => {
  it('is a valid FlowSpec', () => {
    expect(FlowSpec.safeParse(flow).error?.issues).toBeUndefined()
  })

  it.each(RUNTIMES)('compiles for %s', (runtime) => {
    const { code } = compileSpec(flow, runtime)
    expect(code).toContain('escalat')
  })

  it.each([
    ['high', 'escalate', 'Page the on-call engineer.'],
    ['normal', 'reply', 'Thank you, we are looking.'],
  ] as const)('runs: a %s ticket takes the %s branch', async (urgency, branch, answer) => {
    const model = scriptedModel(urgency)
    const state = await new FlowRuntime().execute(flow, { ticket: 'The site is down.' }, createExecutionContext({ llmClient: model.client }))
    expect(model.asked).toEqual(['rate', branch])
    expect(state.toJSON()).toMatchObject({ triage: { urgency }, answer })
  })
})

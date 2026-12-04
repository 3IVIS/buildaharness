import { describe, expect, it } from 'vitest'
import { runStandingRulesStage, type StandingRulesPorts } from './turn-standing-rules-stage'

interface Cl { question: boolean; carryOn: boolean }
function make(over: Partial<StandingRulesPorts<Cl, string, string>> = {}, cl: Cl = { question: false, carryOn: false }) {
  const log: string[] = []
  const ports: StandingRulesPorts<Cl, string, string> = {
    classification: cl,
    plan: 'plan',
    resolveOptIn: () => 'opt',
    setOptIn: (o) => log.push(`optin ${o}`),
    constraintsOn: true,
    applyConstraints: async () => { log.push('constraints'); return ['be brief'] },
    constraintsLead: 'RULES:\n',
    constraintsTail: ']',
    isPlanQuestionRouted: (plan, c) => plan !== null && c.question,
    planStateBlock: (p) => `[state ${p}]`,
    shouldSetAside: (plan, c) => plan !== null && !c.carryOn,
    stuckPlanNudge: (p) => `[stuck ${p}]`,
    ...over,
  }
  return { ports, log }
}

describe('runStandingRulesStage', () => {
  it('hands the opt-in resolution on before reading the rules, and tells the model the rules in force', async () => {
    const { ports, log } = make({ shouldSetAside: () => false })
    const r = await runStandingRulesStage(ports)
    expect(log).toEqual(['optin opt', 'constraints'])
    expect(r.promptAddition).toContain('RULES:')
    expect(r.promptAddition).toContain('be brief')
    expect(r).toMatchObject({ optInPlan: 'opt', planQuestionPlan: null, setAsidePlan: null })
  })
  it('answers a plan question from the plan state and does not also set the plan aside', async () => {
    const { ports } = make({ constraintsOn: false }, { question: true, carryOn: false })
    const r = await runStandingRulesStage(ports)
    expect(r).toEqual({ promptAddition: '[state plan]', optInPlan: 'opt', planQuestionPlan: 'plan', setAsidePlan: null })
  })
  it('sets a stuck plan aside with a nudge when the message does not carry it on', async () => {
    const { ports } = make({ constraintsOn: false })
    expect(await runStandingRulesStage(ports)).toEqual({ promptAddition: '[stuck plan]', optInPlan: 'opt', planQuestionPlan: null, setAsidePlan: 'plan' })
  })
  it('adds nothing with no plan and no constraints', async () => {
    const { ports, log } = make({ constraintsOn: false, plan: null })
    expect(await runStandingRulesStage(ports)).toEqual({ promptAddition: '', optInPlan: 'opt', planQuestionPlan: null, setAsidePlan: null })
    expect(log).toEqual(['optin opt'])
  })
})

import { describe, expect, it } from 'vitest'
import type { ILLMClient } from '../llm-client'
import { buildStepInstruction, defaultOnFlag, migrateLegacyPlanRecord, newDraftPlanRecord, personalisePlanTemplate, renderPlanFileMarkdown, sketchPlan, summarisePlanTasks, validatePlanTaskGraph, verifyPlanDraft } from './plan-support'

function client(reply: string | Error): ILLMClient {
  const run = async (): Promise<string> => {
    if (reply instanceof Error) throw reply
    return reply
  }
  return { callChatSync: run, callChatStructured: async () => ({ content: await run(), toolCalls: [] }), callChat: run as never } as unknown as ILLMClient
}

const t = (id: string, depends_on: string[] = []) => ({ id, description: `do ${id}`, depends_on })

describe('plan support', () => {
  it('finds duplicate ids, unknown dependencies and cycles', () => {
    expect(validatePlanTaskGraph([t('a'), t('b', ['a'])])).toEqual([])
    expect(validatePlanTaskGraph([t('a'), t('a')])).toEqual(["Duplicate task id: 'a'"])
    expect(validatePlanTaskGraph([t('a', ['x'])])).toEqual(["Task 'a' depends_on unknown task 'x'"])
    expect(validatePlanTaskGraph([t('a', ['b']), t('b', ['a'])])).toEqual(["Dependency cycle detected involving task 'a'"])
  })

  it('verifies a draft: graph error fails fast, a bad review gives no notes', async () => {
    expect(await verifyPlanDraft(client('{"findings":[]}'), [t('a', ['x'])], 'c', 'r')).toMatchObject({ kind: 'graph_invalid' })
    expect(await verifyPlanDraft(client('{"findings":["missing tests", 3]}'), [t('a')], 'c', 'r', undefined, undefined, () => 'T')).toEqual({ kind: 'verified', reviewNotes: ['missing tests'], verifiedAt: 'T' })
    expect(await verifyPlanDraft(client(new Error('503')), [t('a')], 'c', 'r')).toMatchObject({ kind: 'verified', reviewNotes: [] })
  })

  it('sketches, or gives null on an empty reply or a failure', async () => {
    expect(await sketchPlan(client('  1. a  '), 'q', 'g', undefined, undefined)).toEqual({ reply: '1. a' })
    expect(await sketchPlan(client('  '), 'q', undefined, undefined, undefined)).toBeNull()
    expect(await sketchPlan(client(new Error('x')), 'q', undefined, undefined, undefined)).toBeNull()
  })

  it('personalises a template and takes the risk from the template', async () => {
    const template = { name: 'tpl', success_criteria: 'sc', tasks: [{ id: 'a', title: 'A', depends_on: [], risk_level: 'HIGH' as const }, { id: 'b', title: 'B', depends_on: ['a'], risk_level: 'LOW' as const }] }
    const reply = JSON.stringify({ tasks: [{ id: 'a', description: 'x', depends_on: [] }, { id: 'z', description: 'y', depends_on: ['a'] }] })
    expect(await personalisePlanTemplate(client(reply), 'm', template)).toEqual({ templateName: 'tpl', successCriteria: 'sc', tasks: [{ id: 'a', description: 'x', depends_on: [], riskLevel: 'HIGH' }, { id: 'z', description: 'y', depends_on: ['a'], riskLevel: 'LOW' }] })
    expect(await personalisePlanTemplate(client('{"tasks":[{"id":"a","description":"x","depends_on":[]}]}'), 'm', template)).toBeNull()
  })

  it('reads the step gate and builds the step instruction', () => {
    expect([undefined, '', 'on'].map(defaultOnFlag)).toEqual([true, true, true])
    expect(['0', 'Off', 'disabled'].map(defaultOnFlag)).toEqual([false, false, false])
    expect(buildStepInstruction('do x')).toContain('"do x"')
  })

  it('migrates an old-format record and leaves a current one alone', () => {
    const old = { templateName: 'p', successCriteria: 's', tasks: [], status: 'active' as const, createdAt: 'c', updatedAt: 'u' }
    expect(migrateLegacyPlanRecord(old as never)).toEqual({ templateName: 'p', successCriteria: 's', rationale: '', tasks: [], mode: 'active', executingOnPlan: true, createdAt: 'c', updatedAt: 'u' })
    const cur = { ...newDraftPlanRecord(null, () => 'n') }
    expect(migrateLegacyPlanRecord(cur as never)).toBe(cur)
    expect(cur).toEqual({ templateName: null, successCriteria: '', rationale: '', tasks: [], mode: 'drafting', executingOnPlan: false, createdAt: 'n', updatedAt: 'n' })
  })

  it('renders the file view and the task summary', () => {
    const plan = { ...newDraftPlanRecord('p', () => 'N'), rationale: 'why', reviewNotes: ['n1'], verifiedAt: 'V' }
    const md = renderPlanFileMarkdown(plan)
    expect(md).toContain('# Plan: p')
    expect(md).toContain('## Rationale\nwhy')
    expect(md).toContain('- n1')
    expect(md.endsWith('_Verified at: V_\n')).toBe(true)
    expect(summarisePlanTasks([{ id: 'a', description: 'd', depends_on: ['b'], status: 'PENDING', cancelled: true, statusNote: 'why', riskLevel: 'LOW' }, { id: 'b', description: 'e', depends_on: [], status: 'COMPLETE' }])).toEqual([
      { id: 'a', description: 'd', status: 'PENDING', note: 'why', dependsOn: ['b'], cancelled: true, riskLevel: 'LOW' },
      { id: 'b', description: 'e', status: 'COMPLETE' },
    ])
  })
})

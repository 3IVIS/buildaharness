// @vitest-environment node
// The `features` section of an app design: what the validator accepts and refuses, and where it says so.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { formatIssues, validateDesign, type DesignIssue, type PartCatalogue } from '@buildaharness/flow-spec/design'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const catalogue = JSON.parse(readFileSync(join(ROOT, 'packages/nodes/parts.json'), 'utf8')) as PartCatalogue
const base = JSON.parse(readFileSync(join(ROOT, 'packages/doc-triage-reference/design/doc-triage.app.json'), 'utf8')) as Record<string, any>

const FEATURES = () => [
  { id: 'plan-mode', description: 'Plans.', kind: 'mode', choices: ['legacy', 'gated'], default: 'legacy', who: 'user', caution: 'Plans can run several steps.' },
  { id: 'ask', description: 'May ask questions.', kind: 'switch', who: 'user' },
  { id: 'deep-checks', description: 'More checks.', kind: 'switch', who: 'operator', env: 'DOCTRIAGE_DEEP_CHECKS', requires: ['ask'] },
  { id: 'max-steps', description: 'Steps per plan.', kind: 'budget', min: 1, max: 20, default: 8, integer: true, who: 'user' },
  { id: 'approval-staging', description: 'Always on.', kind: 'switch', default: true, locked: true, who: 'operator' },
]

function check(change: (d: Record<string, any>) => void = () => {}): DesignIssue[] {
  const d = structuredClone(base)
  d.features = FEATURES()
  change(d)
  const result = validateDesign(d, catalogue)
  return result.ok ? [] : result.issues
}

function expectIssue(issues: DesignIssue[], path: string, fragment: string): void {
  expect(issues.find((i) => i.path === path && i.message.includes(fragment)), `expected "${path}: …${fragment}…" in\n${formatIssues(issues)}`).toBeDefined()
}

describe('features in a design', () => {
  it('are accepted when well formed, and a design without them is unchanged', () => {
    expect(formatIssues(check())).toBe('')
    expect(validateDesign(base, catalogue).ok).toBe(true)
  })

  it('refuse a duplicate id, an id that is not a name, and an unknown key', () => {
    expectIssue(check((d) => d.features.push({ ...d.features[1] })), 'features[5].id', 'already')
    expectIssue(check((d) => (d.features[1].id = 'Not A Name')), 'features[1].id', 'lower-case')
    expectIssue(check((d) => (d.features[1].colour = 'red')), 'features[1]', 'unknown key "colour"')
  })

  it('check each kind has what it needs and nothing of another kind', () => {
    expectIssue(check((d) => delete d.features[0].default), 'features[0].default', 'a mode needs a default')
    expectIssue(check((d) => (d.features[0].default = 'other')), 'features[0].default', 'not one of the choices')
    expectIssue(check((d) => delete d.features[0].choices), 'features[0].choices', 'needs its choices')
    expectIssue(check((d) => (d.features[1].choices = ['a', 'b'])), 'features[1].choices', 'only a mode')
    expectIssue(check((d) => (d.features[1].default = 'on')), 'features[1].default', 'true or false')
    expectIssue(check((d) => delete d.features[3].max), 'features[3].max', 'needs min and max')
    expectIssue(check((d) => (d.features[3].default = 50)), 'features[3].default', 'between')
    expectIssue(check((d) => (d.features[3].default = 2.5)), 'features[3].default', 'whole number')
    expectIssue(check((d) => (d.features[3].min = 30)), 'features[3].min', 'above max')
    expectIssue(check((d) => (d.features[1].min = 1)), 'features[1].min', 'only a budget')
  })

  it('a budget may leave its upper limit open, and may refuse its lower limit itself', () => {
    const open = (d: any): void => {
      delete d.features[3].max
      d.features[3].no_max = true
    }
    expect(check(open)).toEqual([])
    expectIssue(check((d) => { open(d); d.features[3].max = 9 }), 'features[3].max', 'no_max')
    expectIssue(check((d) => (d.features[1].no_max = true)), 'features[1].no_max', 'only a budget')
    expectIssue(check((d) => (d.features[1].min_exclusive = true)), 'features[1].min_exclusive', 'only a budget')
    // the default may be the lower limit itself: it then means "not set"
    expect(check((d) => { d.features[3].min_exclusive = true; d.features[3].default = d.features[3].min })).toEqual([])
    expectIssue(check((d) => { d.features[3].min_exclusive = true; d.features[3].max = d.features[3].min }), 'features[3].min', 'not below max')
  })

  it('refuse a locked feature without a default, or one that is pinned or has a requirement', () => {
    expectIssue(check((d) => delete d.features[4].default), 'features[4].default', 'locked')
    expectIssue(check((d) => (d.features[4].env = 'DOCTRIAGE_X')), 'features[4].env', 'locked')
  })

  it('refuse an operator feature that nobody can change, and an env name that is not the app\'s', () => {
    expectIssue(check((d) => delete d.features[2].env), 'features[2].env', 'operator')
    expectIssue(check((d) => (d.features[2].env = 'OTHER_X')), 'features[2].env', 'DOCTRIAGE_')
    expectIssue(check((d) => (d.features[1].env = 'DOCTRIAGE_DEEP_CHECKS')), 'features[2].env', 'already')
    expectIssue(check((d) => (d.settings.dup = { type: 'string', env: 'DOCTRIAGE_DEEP_CHECKS' })), 'features[2].env', 'already')
  })

  it('refuse requires that name nothing, itself, a feature that is not a switch, or go round in a circle', () => {
    expectIssue(check((d) => (d.features[2].requires = ['nope'])), 'features[2].requires[0]', 'not a feature')
    expectIssue(check((d) => (d.features[2].requires = ['deep-checks'])), 'features[2].requires[0]', 'itself')
    expectIssue(check((d) => (d.features[2].requires = ['plan-mode'])), 'features[2].requires[0]', 'switch')
    expectIssue(check((d) => (d.features[1].requires = ['deep-checks'])), 'features[1].requires', 'circle')
  })

  it('refuse a default that is on when what it requires is off by default', () => {
    expectIssue(check((d) => (d.features[2].default = true)), 'features[2].default', 'requires "ask"')
  })

  it('let an action need features that exist and are switches', () => {
    expect(formatIssues(check((d) => (d.actions.list.needs_features = ['ask'])))).toBe('')
    expectIssue(check((d) => (d.actions.list.needs_features = ['nope'])), 'actions.list.needs_features[0]', 'not a feature')
    expectIssue(check((d) => (d.actions.list.needs_features = ['plan-mode'])), 'actions.list.needs_features[0]', 'switch')
  })

  it('are needed by an action only when the design has them, and take the command name "features"', () => {
    const d = structuredClone(base)
    d.actions.list.needs_features = ['ask']
    const result = validateDesign(d, catalogue)
    expect(result.ok ? '' : formatIssues(result.issues)).toContain('actions.list.needs_features: the design has no `features`')
    expectIssue(check((x) => (x.actions.features = structuredClone(x.actions.list))), 'actions.features', 'features')
  })

  it('are refused by exports to every framework, with a clear message', () => {
    const d = structuredClone(base)
    d.features = FEATURES()
    const result = validateDesign(d, catalogue, { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    expectIssue(result.ok ? [] : result.issues, 'features', 'exports do not carry features')
  })

  it('need the part description that says how a generator writes them', () => {
    const d = structuredClone(base)
    d.features = FEATURES()
    const without = { parts: catalogue.parts.map((p) => (p.id === 'parts.features' ? { ...p, codegen: undefined } : p)) }
    const result = validateDesign(d, without)
    expectIssue(result.ok ? [] : result.issues, 'features', 'parts.features')
  })
})

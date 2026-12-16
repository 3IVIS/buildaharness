// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateDesign } from '@buildaharness/flow-spec/design'
import { DEFAULT_SAFETY_LEVEL, SAFETY_LEVELS, SAFETY_LEVEL_IDS, applySafetyLevel, describeSafetyLevel, planSafetyLevel, type SafetyLevel } from '../src/index.js'
import { REPO, catalogue, examples } from './support.js'

const mailDesign = () => JSON.parse(readFileSync(join(REPO, 'packages/app-generator/test/fixtures/mail-actions/mail-actions.app.json'), 'utf8')) as Record<string, any>
/** The mail design with a switch that lets a single change apply at once (as the generator's own tests write it). */
function withApplyingSwitch(): Record<string, any> {
  const d = mailDesign()
  d.features = [{ id: 'organise-without-asking', description: 'Single changes apply at once.', kind: 'switch', who: 'user' }]
  d.decisions.organise.apply_without_asking = { feature: 'organise-without-asking' }
  return d
}
const allDesigns = () => [...examples().map((e) => ({ name: e.name, design: e.design })), { name: 'mail-actions', design: mailDesign() }, { name: 'mail-with-switch', design: withApplyingSwitch() }]

const capOf = (d: any): number | undefined => (d.model?.cap_setting ? d.settings?.[d.model.cap_setting]?.default : undefined)
const applyingFeatures = (d: any): string[] => {
  const ids: string[] = []
  const walk = (n: any) => {
    if (Array.isArray(n)) n.forEach(walk)
    else if (n && typeof n === 'object') {
      if (n.apply_without_asking?.feature) ids.push(n.apply_without_asking.feature)
      Object.values(n).forEach(walk)
    }
  }
  walk(d)
  return ids
}
const featureDefault = (d: any, id: string) => d.features?.find((f: any) => f.id === id)?.default

describe('the three levels', () => {
  it('are named by what happens, ask_big is the default, and only the third is an opt-in with risks', () => {
    expect(SAFETY_LEVEL_IDS).toEqual(['ask_first', 'ask_big', 'ask_risky'])
    expect(DEFAULT_SAFETY_LEVEL).toBe('ask_big')
    expect(SAFETY_LEVELS.ask_first.label).toBe('Ask me first')
    expect(SAFETY_LEVELS.ask_big.label).toBe('Ask for big things')
    expect(SAFETY_LEVELS.ask_risky.label).toBe("Ask only when it's risky")
    expect(SAFETY_LEVEL_IDS.filter((l) => SAFETY_LEVELS[l].optIn)).toEqual(['ask_risky'])
    expect(SAFETY_LEVELS.ask_risky.risks.length).toBeGreaterThan(2)
    expect(SAFETY_LEVELS.ask_first.risks).toEqual([])
    expect(SAFETY_LEVELS.ask_big.risks).toEqual([])
  })

  it('describe themselves in plain words: no setting names, no jargon', () => {
    for (const level of SAFETY_LEVEL_IDS) {
      const d = describeSafetyLevel(level)
      const all = [d.label, d.summary, ...d.details, ...d.risks].join(' ')
      for (const jargon of ['apply_without_asking', 'feature', 'cap_setting', 'delay_seconds', 'ceiling', 'JSON', 'default:', 'env']) expect(all, `${level} ${jargon}`).not.toContain(jargon)
      expect(d.details.length).toBeGreaterThan(1)
    }
    expect(describeSafetyLevel('ask_risky').optIn).toBe(true)
    expect(describeSafetyLevel('ask_risky').risks.length).toBeGreaterThan(0)
  })
})

describe('applying a level', () => {
  it('is pure: the design handed in is not changed, and the same call gives the same answer', () => {
    for (const { design } of allDesigns()) {
      const before = JSON.stringify(design)
      for (const level of SAFETY_LEVEL_IDS) {
        const a = applySafetyLevel(design, level)
        expect(JSON.stringify(design)).toBe(before)
        expect(JSON.stringify(applySafetyLevel(design, level))).toBe(JSON.stringify(a))
      }
    }
  })

  it('every level leaves every example (and the mail design) valid for the real validator', () => {
    for (const { name, design } of allDesigns()) {
      for (const level of SAFETY_LEVEL_IDS) {
        const r = validateDesign(applySafetyLevel(design, level), catalogue)
        expect(r.ok, `${name} ${level} ${r.ok ? '' : JSON.stringify(r.issues)}`).toBe(true)
      }
    }
  })

  it('is idempotent', () => {
    for (const { design } of allDesigns()) {
      for (const level of SAFETY_LEVEL_IDS) {
        const once = applySafetyLevel(design, level)
        expect(applySafetyLevel(once, level)).toEqual(once)
      }
    }
  })

  it('the two safer levels never make anything less safe than the design as written', () => {
    for (const { name, design } of allDesigns()) {
      for (const level of ['ask_first', 'ask_big'] as SafetyLevel[]) {
        const after = applySafetyLevel(design, level) as any
        const capBefore = capOf(design)
        const capAfter = capOf(after)
        if (capBefore !== undefined) expect(capAfter!, `${name} ${level} cap`).toBeLessThanOrEqual(capBefore)
        // when a cap is added, there was none before: that is safer
        if (capBefore === undefined && design.model?.cap_setting) expect(capAfter, `${name} ${level}`).toBeGreaterThan(0)
        for (const id of applyingFeatures(design)) if (featureDefault(design, id) !== true) expect(featureDefault(after, id), `${name} ${level} ${id}`).not.toBe(true)
        for (const id of applyingFeatures(design)) if (featureDefault(design, id) !== true) expect(featureDefault(after, id)).toBe(featureDefault(design, id))
      }
    }
  })

  it('the standard level leaves a design with a spending limit exactly as it is', () => {
    for (const { name, design } of allDesigns()) {
      if (design.model && capOf(design) !== undefined) expect(applySafetyLevel(design, 'ask_big'), name).toEqual(design)
    }
  })

  it('the standard level gives an app that calls a model a spending limit when it has none', () => {
    const d = JSON.parse(JSON.stringify(examples().find((e) => e.name === 'notes')!.design))
    delete d.settings.budgetUsd.default
    const plan = planSafetyLevel(d, 'ask_big')
    expect((plan.design.settings as any).budgetUsd.default).toBe(1)
    expect(plan.changes).toHaveLength(1)
    expect(plan.changes[0]!.text).toContain('$1')
    expect(validateDesign(plan.design, catalogue).ok).toBe(true)
  })

  it('"Ask me first" lowers the spending limit, and it is lowered only when the design allowed more', () => {
    const d = examples().find((e) => e.name === 'notes')!.design
    expect((applySafetyLevel(d, 'ask_first') as any).settings.budgetUsd.default).toBe(0.25)
    const low = JSON.parse(JSON.stringify(d))
    low.settings.budgetUsd.default = 0.1
    expect((applySafetyLevel(low, 'ask_first') as any).settings.budgetUsd.default).toBe(0.1)
  })

  it('the switches that apply a single change without asking live in the settings: "Ask me first" switches them off, "Ask for big things" puts them back as made, "Ask only when it\'s risky" switches them on only where a person may', () => {
    const d = withApplyingSwitch()
    expect(applyingFeatures(d)).toEqual(['organise-without-asking'])
    // the design itself can never have it on (the validator refuses it), and no level changes the design's own default
    for (const level of SAFETY_LEVEL_IDS) expect(featureDefault(applySafetyLevel(d, level), 'organise-without-asking')).toBeUndefined()

    const risky = planSafetyLevel(d, 'ask_risky')
    expect(risky.settings.features).toEqual({ 'organise-without-asking': true })
    expect(risky.changes.map((c) => c.path)).toContain('settings.features.organise-without-asking')
    const first = planSafetyLevel(d, 'ask_first', risky.settings)
    expect(first.settings.features).toEqual({ 'organise-without-asking': false })
    const big = planSafetyLevel(d, 'ask_big', risky.settings)
    expect(big.settings.features).toBeUndefined()

    // not where a person may not switch it, or where it needs something that is off
    const locked = JSON.parse(JSON.stringify(d))
    locked.features[0].locked = true
    expect(planSafetyLevel(locked, 'ask_risky').settings.features).toBeUndefined()
    const operator = JSON.parse(JSON.stringify(d))
    operator.features[0].who = 'operator'
    expect(planSafetyLevel(operator, 'ask_risky').settings.features).toBeUndefined()
    const needy = JSON.parse(JSON.stringify(d))
    needy.features.push({ id: 'other', description: 'Something else.', kind: 'switch', who: 'user' })
    needy.features[0].requires = ['other']
    expect(planSafetyLevel(needy, 'ask_risky').settings.features).toBeUndefined()
    // and the settings it writes are a valid project: the feature exists in the design
    expect(validateDesign(risky.design, catalogue).ok).toBe(true)
  })

  it('mail: "Ask me first" holds an approved message and limits a bulk change; the other levels leave both as written', () => {
    const d = mailDesign()
    const first = planSafetyLevel(d, 'ask_first')
    expect(first.changes.some((c) => c.path.endsWith('delay_seconds'))).toBe(true)
    expect(JSON.stringify(first.design)).toContain('"delay_seconds":30')
    expect(JSON.stringify(first.design)).toContain('"ceiling":20')
    for (const level of ['ask_big', 'ask_risky'] as SafetyLevel[]) {
      const p = applySafetyLevel(d, level) as any
      expect(JSON.stringify(p).includes('"delay_seconds":30') && !JSON.stringify(d).includes('"delay_seconds":30')).toBe(false)
    }
    // a longer delay and a lower ceiling of the design itself are kept
    const own = JSON.parse(JSON.stringify(d).replace(/"send_setting":/g, '"delay_seconds":120,"send_setting":'))
    expect(JSON.stringify(applySafetyLevel(own, 'ask_first'))).toContain('"delay_seconds":120')
  })

  it('"Ask only when it\'s risky" is the only one that raises a spending limit, and it never lifts the limit', () => {
    const d = examples().find((e) => e.name === 'notes')!.design
    expect((applySafetyLevel(d, 'ask_risky') as any).settings.budgetUsd.default).toBe(2)
    const rich = JSON.parse(JSON.stringify(d))
    rich.settings.budgetUsd.default = 10
    expect((applySafetyLevel(rich, 'ask_risky') as any).settings.budgetUsd.default).toBe(10)
  })

  it('a design with no model and no switches comes back unchanged', () => {
    const d = { design_version: '0.1', identity: { id: 'x', name: 'X', version: '1.0.0', envPrefix: 'X' } }
    for (const level of SAFETY_LEVEL_IDS) expect(planSafetyLevel(d, level).changes).toEqual([])
  })
})

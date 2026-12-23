import { describe, expect, it } from 'vitest'
import { stepRefProblems } from './step-refs'

// A neutral example: a recipe.
interface Step { id: string; makes?: 'dough' | 'heat'; uses?: string; when?: string }
const rules = {
  refs: (s: Step) => [...(s.uses !== undefined ? [{ name: 'uses', to: s.uses, kinds: ['dough'] }] : []), ...(s.when !== undefined ? [{ name: 'when', to: s.when }] : [])],
  gives: (s: Step) => s.makes,
}

describe('stepRefProblems', () => {
  it('accepts references to earlier steps of the right kind', () => {
    expect(stepRefProblems<Step>([{ id: 'mix', makes: 'dough' }, { id: 'oven', makes: 'heat' }, { id: 'bake', uses: 'mix', when: 'oven' }], rules)).toEqual([])
  })

  it('names each broken reference', () => {
    const steps: Step[] = [
      { id: 'a', uses: 'b' },
      { id: 'b', makes: 'heat', when: 'b' },
      { id: 'c', uses: 'b', when: 'a' },
      { id: 'd', uses: 'gone', when: '' },
    ]
    expect(stepRefProblems(steps, rules).map((p) => `${p.stepId}.${p.name}:${p.code}`)).toEqual([
      'a.uses:not_earlier', 'b.when:not_earlier', 'c.uses:wrong_kind', 'c.when:wrong_kind', 'd.uses:missing', 'd.when:unset',
    ])
  })
})

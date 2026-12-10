import { describe, it, expect } from 'vitest'
import { loadTemplate, listTemplateNames } from './index.js'

const EXPECTED_TEMPLATE_NAMES = [
  'problem_solving',
  'project_planning',
  'research_analysis',
  'decision_making',
  'process_improvement',
  'content_creation',
  'trip_planning',
]

describe('loadTemplate / listTemplateNames', () => {
  it('lists exactly the 7 mirrored templates', () => {
    expect(listTemplateNames().sort()).toEqual([...EXPECTED_TEMPLATE_NAMES].sort())
  })

  it.each(EXPECTED_TEMPLATE_NAMES)('loads a valid PlanTemplate shape for %s', (name) => {
    const template = loadTemplate(name)
    expect(template.name).toBe(name)
    expect(typeof template.success_criteria).toBe('string')
    expect(template.success_criteria.length).toBeGreaterThan(0)
    expect(Array.isArray(template.tasks)).toBe(true)
    expect(template.tasks.length).toBeGreaterThan(0)
    for (const task of template.tasks) {
      expect(typeof task.id).toBe('string')
      expect(typeof task.title).toBe('string')
      expect(typeof task.description).toBe('string')
      expect(Array.isArray(task.depends_on)).toBe(true)
      expect(['LOW', 'MEDIUM', 'HIGH']).toContain(task.risk_level)
    }
  })

  it('throws on an unknown template name', () => {
    expect(() => loadTemplate('not_a_real_template')).toThrow(/Unknown plan template/)
  })
})

describe('loadTemplate own-property lookup', () => {
  it('does not resolve inherited Object.prototype members as templates', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(() => loadTemplate(name)).toThrow(/Unknown plan template/)
    }
  })
})

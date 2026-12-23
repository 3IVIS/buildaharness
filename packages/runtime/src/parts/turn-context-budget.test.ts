import { describe, expect, it } from 'vitest'
import { createTextBudget, clipLine } from './turn-context'

describe('clipLine', () => {
  it('flattens a recipe step so it cannot start a line of its own', () => {
    expect(clipLine('  Boil\n# Serve\tnow ', 40)).toBe('Boil # Serve now')
    expect(clipLine('abcdef', 4)).toBe('abc…')
    expect(clipLine('abcd', 4)).toBe('abcd')
  })
})

describe('createTextBudget', () => {
  it('keeps the room held for an item that must get in', () => {
    const budget = createTextBudget(10)
    budget.hold(5)
    expect(budget.take('soup')).toBe(true)
    expect(budget.take('x')).toBe(false)
    expect(budget.take('stew', { release: 5 })).toBe(true)
    expect(budget.take('')).toBe(false)
  })

  it('wants room for a heading with the first line, without counting it', () => {
    const budget = createTextBudget(10)
    expect(budget.take('eggs', { heading: 'pantry' })).toBe(false)
    expect(budget.take('egg', { heading: 'cold' })).toBe(true)
    budget.spend(6)
    expect(budget.take('')).toBe(false)
  })
})

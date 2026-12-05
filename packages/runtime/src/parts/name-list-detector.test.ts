import { describe, expect, it } from 'vitest'
import { findNameList, nameShapedLine } from './name-list-detector'

const RULES = { numbered: /^\d{1,2}[.)]\s+(.+)$/, bullet: /^[-*]\s+(.+)$/, connectors: new Set(['am', 'the']), minItems: 3, maxWordsPerItem: 4, minCapitalizedRatio: 0.6 }

describe('name list detector', () => {
  it('reads a name and strips the marker', () => {
    expect(nameShapedLine('1. Grundschule am Platz', RULES)).toBe('Grundschule am Platz')
    expect(nameShapedLine('- Oak School', RULES)).toBe('Oak School')
  })
  it('rejects a sentence, a long line and a connector-only line', () => {
    expect(nameShapedLine('add a submit button', RULES)).toBeNull()
    expect(nameShapedLine('One Two Three Four Five', RULES)).toBeNull()
    expect(nameShapedLine('the am', RULES)).toBeNull()
  })
  it('finds the longest run, blank lines do not break it, below the minimum is null', () => {
    expect(findNameList('Look up:\nAlpha School\n\nBeta School\nGamma School\nfix it\nX Y\nZ W', RULES)).toEqual(['Alpha School', 'Beta School', 'Gamma School'])
    expect(findNameList('Alpha School\nBeta School', RULES)).toBeNull()
  })
})

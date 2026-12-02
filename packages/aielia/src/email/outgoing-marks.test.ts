import { describe, expect, it } from 'vitest'
import { GAP_CLOSE, GAP_OPEN, UNVERIFIED_MARK, findGaps } from './draft.js'
import * as shared from '../mail-contract.js'

/** The drafting module and the shared outgoing-text check keep their own copies of the marks; they must stay equal. */
describe('outgoing text marks', () => {
  it('draft.ts and the shared check agree', () => {
    expect([GAP_OPEN, GAP_CLOSE, UNVERIFIED_MARK]).toEqual([shared.GAP_OPEN, shared.GAP_CLOSE, shared.UNVERIFIED_MARK])
    const text = 'a [[GAP: one?]] b [[GAP: two?]]'
    expect(findGaps(text)).toEqual(shared.findGaps(text))
  })
})

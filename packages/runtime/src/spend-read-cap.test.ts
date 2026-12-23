import { describe, expect, it } from 'vitest'
import { readSpendCap } from './spend'

describe('readSpendCap', () => {
  it('reads an amount, and nothing as no limit', () => {
    expect(readSpendCap(' 2.5 ')).toEqual({ ok: true, capUsd: 2.5 })
    expect(readSpendCap('  ')).toEqual({ ok: true, capUsd: undefined })
  })

  it('does not take a typo, zero or a negative amount for a cap or for no limit', () => {
    for (const text of ['five', '0', '-1', 'Infinity', '2,5']) expect(readSpendCap(text)).toEqual({ ok: false })
  })
})

import { describe, it, expect } from 'vitest'
import { checkLedger } from './check-test-ledger.mjs'

const row = (over) => ({ path: 'a.test.py', group: 'g', protects: '', disposition: 'port', status: 'open', ...over })
const has = (...files) => (p) => files.includes(p)

describe('test ledger', () => {
  it('an open row with its file present is fine', () => {
    expect(checkLedger([row()], has('a.test.py'))).toEqual([])
  })
  it('a file that disappears without a finished row fails', () => {
    expect(checkLedger([row()], has())[0]).toMatch(/gone but its row is not finished/)
  })
  it('a finished port needs a replacement that exists', () => {
    expect(checkLedger([row({ status: 'done' })], has())[0]).toMatch(/without naming a replacement/)
    expect(checkLedger([row({ status: 'done', replacement: 'b.test.ts' })], has())[0]).toMatch(/does not exist/)
    expect(checkLedger([row({ status: 'done', replacement: 'b.test.ts' })], has('b.test.ts'))).toEqual([])
  })
  it('retiring needs a reason, and a kept file may not vanish', () => {
    expect(checkLedger([row({ disposition: 'retire', status: 'done' })], has())[0]).toMatch(/without a reason/)
    expect(checkLedger([row({ disposition: 'keep', status: 'done' })], has())[0]).toMatch(/marked keep but gone/)
  })
})

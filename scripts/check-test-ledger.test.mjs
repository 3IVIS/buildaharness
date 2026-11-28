import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLedger } from './check-test-ledger.mjs'

const row = (over) => ({ path: 'a.test.py', group: 'g', protects: '', disposition: 'port', status: 'open', ...over })
const has = (...files) => (p) => files.includes(p)

test('an open row with its file present is fine', () => {
  assert.deepEqual(checkLedger([row()], has('a.test.py')), [])
})
test('a file that disappears without a finished row fails', () => {
  assert.match(checkLedger([row()], has())[0], /gone but its row is not finished/)
})
test('a finished port needs a replacement that exists', () => {
  assert.match(checkLedger([row({ status: 'done' })], has())[0], /without naming a replacement/)
  assert.match(checkLedger([row({ status: 'done', replacement: 'b.test.ts' })], has())[0], /does not exist/)
  assert.deepEqual(checkLedger([row({ status: 'done', replacement: 'b.test.ts' })], has('b.test.ts')), [])
})
test('retiring needs a reason, and a kept file may not vanish', () => {
  assert.match(checkLedger([row({ disposition: 'retire', status: 'done' })], has())[0], /without a reason/)
  assert.match(checkLedger([row({ disposition: 'keep', status: 'done' })], has())[0], /marked keep but gone/)
})

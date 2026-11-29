import { describe, it, expect } from 'vitest'
import { checkFrozen } from './check-frozen-python.mjs'

const listed = ['adapter/main.py']

describe('frozen Python', () => {
  it('listed files are fine, and so are tests and other languages', () => {
    expect(checkFrozen(['adapter/main.py', 'adapter/tests/test_new.py', 'adapter/x.json', 'scripts/a.py'], listed)).toEqual([])
  })
  it('a new file under adapter/ fails', () => {
    expect(checkFrozen(['adapter/main.py', 'adapter/harness/new.py'], listed)).toEqual([
      'adapter/harness/new.py: new Python file; write it in TypeScript',
    ])
  })
  it('a removed file has to leave the list', () => {
    expect(checkFrozen([], listed)[0]).toMatch(/gone/)
  })
})

import { describe, expect, it } from 'vitest'
import { parseFilingAnswer } from './mail-filing-suggestions'

describe('parseFilingAnswer', () => {
  it('keeps an entry that names only its thread: the other fields are checked one by one, not required', () => {
    const read = parseFilingAnswer('{"filing":[{"threadId":"t1"}]}', new Set(['t1']), [])
    expect([...read.keys()]).toEqual(['t1'])
    expect(read.get('t1')!.folder).toBeUndefined()
  })
})

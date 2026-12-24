import { describe, expect, it } from 'vitest'
import { NO_TRACE } from '@buildaharness/aielia'
import { explainInputFromEntries } from './explain-input'

describe('"Why?" about a reply read back from the kept conversation', () => {
  it('says the record of its run was not kept, not that no turn has run', () => {
    expect(explainInputFromEntries([{ id: 'u', kind: 'user', content: 'q' }, { id: 'a', kind: 'assistant', content: 'r', restored: true }]).noTraceReason).toBe(NO_TRACE.restored)
  })
})

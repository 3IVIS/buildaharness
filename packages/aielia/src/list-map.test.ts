import { describe, it, expect } from 'vitest'
import * as listMap from '@buildaharness/runtime'

// email/ imports this module so that it never needs the runtime package, which would give it a model client.
describe('list-map', () => {
  it('passes on the list map and batch judgement only', () => {
    expect(Object.keys(listMap).sort()).toEqual(['estimateBatch', 'judgeBatch', 'mapLimit', 'mapList', 'memoryRecordStore', 'readBatchEntries'])
  })
})

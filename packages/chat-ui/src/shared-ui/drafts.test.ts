import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { dropDrafts, readDraft, useDropDraftsOfRemoved, writeDraft } from './drafts'

afterEach(() => dropDrafts())

describe('what was typed for a removed item', () => {
  const belongs = (key: string, id: string): boolean => key.startsWith('plan:p1:') && key.split(':').slice(2).includes(id)
  it('is forgotten when the item goes, and only then', () => {
    writeDraft('plan:p1:task:t1:notes', 'private', '')
    writeDraft('plan:p1:task:t10:notes', 'ten', '')
    const hook = renderHook(({ scope, ids }: { scope: string; ids: string[] }) => useDropDraftsOfRemoved(scope, ids, belongs), { initialProps: { scope: 'p1', ids: ['t1', 't10'] } })
    hook.rerender({ scope: 'p2', ids: [] })
    hook.rerender({ scope: 'p1', ids: ['t1', 't10'] })
    expect(readDraft('plan:p1:task:t1:notes')?.value).toBe('private')
    hook.rerender({ scope: 'p1', ids: ['t10'] })
    expect(readDraft('plan:p1:task:t1:notes')).toBeUndefined()
    expect(readDraft('plan:p1:task:t10:notes')?.value).toBe('ten')
  })
})

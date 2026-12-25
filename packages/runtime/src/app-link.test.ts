import { describe, expect, it } from 'vitest'
import { handoffFragment, readHandoffFragment } from './app-link'

const raw = (value: unknown): string => `#handoff=${encodeURIComponent(JSON.stringify(value))}`

describe('app handoff', () => {
  it('comes back as it was sent', () => {
    const task = { action: 'new_task', title: 'Reply: the lease & more', notes: 'two\nlines' } as const
    expect(readHandoffFragment(handoffFragment(task))).toEqual(task)
    const open = { action: 'open', ref: { app: 'write', kind: 'article', id: 'a-1f2e3d4c' }, title: '' } as const
    expect(readHandoffFragment(handoffFragment(open))).toEqual(open)
  })

  it('cuts long text and drops control and direction characters', () => {
    const read = readHandoffFragment(raw({ action: 'new_task', title: `\u202e${'x'.repeat(500)}\u0007` }))
    expect(read).toEqual({ action: 'new_task', title: 'x'.repeat(200) })
  })

  it('refuses what is not a handoff', () => {
    for (const hash of ['', '#other', '#handoff=%', '#handoff=nonsense', raw({ action: 'new_task', title: '  ' }), raw({ action: 'delete' }),
      raw({ action: 'open', ref: { app: 'write', kind: 'article', id: '../../x' }, title: 't' })]) {
      expect(readHandoffFragment(hash), hash).toBeUndefined()
    }
  })
})

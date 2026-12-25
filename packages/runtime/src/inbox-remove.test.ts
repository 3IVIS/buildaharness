import { describe, it, expect } from 'vitest'
import { MessageInbox } from './inbox'

describe('MessageInbox.remove', () => {
  it('takes back a waiting message, and says when it has already been polled', () => {
    const inbox = new MessageInbox()
    for (const m of ['a', 'b', 'a']) inbox.enqueue(m)
    expect(inbox.remove('a')).toBe(true)
    expect(inbox.poll().map((e) => e.message)).toEqual(['a', 'b'])
    expect(inbox.remove('a')).toBe(false)
  })
})

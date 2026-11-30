import { describe, expect, it } from 'vitest'
import { createInboxReconciler, MessageInbox, type Delivery } from './inbox'

const inboxWith = (...messages: string[]) => {
  const inbox = new MessageInbox()
  for (const m of messages) inbox.enqueue(m)
  return inbox
}

describe('MessageInbox', () => {
  it('hands out everything once, oldest first', () => {
    const inbox = inboxWith('a', 'b')
    expect(inbox.pendingCount).toBe(2)
    expect(inbox.poll().map((m) => m.message)).toEqual(['a', 'b'])
    expect(inbox.poll()).toEqual([])
  })
})

describe('createInboxReconciler', () => {
  const byPrefix = async ({ message }: { message: string }): Promise<Delivery<string>> =>
    message.startsWith('note') ? { to: 'note' } : message.startsWith('stop') ? { to: 'later', update: 'cancel' } : { to: 'later' }

  it('decides one message per poll and sorts them into notes and follow-ups', async () => {
    const inbox = inboxWith('note 1', 'task 1', 'stop it')
    const r = createInboxReconciler({ inbox, decide: byPrefix })
    expect(await r.poll()).toBeNull()
    expect(r.takeNotes()).toEqual(['note 1'])
    expect(r.takeNotes()).toEqual([])
    expect(await r.poll()).toBeNull()
    expect(r.takeNotes()).toEqual([])
    expect(await r.poll()).toBe('cancel')
    expect(await r.poll()).toBeNull()
    expect(r.drainUnconsumed().map((m) => m.message)).toEqual(['task 1', 'stop it'])
    expect(r.drainUnconsumed()).toEqual([])
  })

  it('drains untaken notes, follow-ups and undecided messages in the order they were sent', async () => {
    const inbox = new MessageInbox()
    const r = createInboxReconciler({ inbox, decide: byPrefix })
    inbox.enqueue('task 1')
    inbox.enqueue('note 2')
    inbox.enqueue('task 3')
    await r.poll()
    await r.poll()
    expect(r.drainUnconsumed().map((m) => m.message)).toEqual(['task 1', 'note 2', 'task 3'])
  })

  it('keeps a message whose decision failed', async () => {
    const r = createInboxReconciler({ inbox: inboxWith('hello'), decide: async () => { throw new Error('no model') } })
    await expect(r.poll()).rejects.toThrow('no model')
    expect(r.takeNotes()).toEqual([])
    expect(r.drainUnconsumed().map((m) => m.message)).toEqual(['hello'])
  })

  it('leaves a message sent after the last poll in the inbox', async () => {
    const inbox = new MessageInbox()
    const r = createInboxReconciler({ inbox, decide: byPrefix })
    await r.poll()
    inbox.enqueue('late')
    expect(r.drainUnconsumed()).toEqual([])
    expect(inbox.pendingCount).toBe(1)
  })
})

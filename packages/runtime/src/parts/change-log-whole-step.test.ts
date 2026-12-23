import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { adapterLogStore, createChangeLog, redoRecorded, undoLatestWhole, type Subject } from './change-log'

interface Book { title: string; shelf: number }

function library() {
  const books = new Map<string, Book>([['b1', { title: 'Emma', shelf: 1 }], ['b2', { title: 'Dune', shelf: 1 }]])
  const subject: Subject<Book> = {
    read: async (id) => books.get(id) ?? null,
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    async write(changes) {
      for (const c of changes) if (c.to === null) books.delete(c.id)
        else books.set(c.id, c.to)
      return changes.map((c) => ({ id: c.id }))
    },
  }
  const log = createChangeLog<Book>({ kind: 'books', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'b:', retain: 10 }) })
  const move = async (shelf: number) => {
    const preview = await log.preview([...books.keys()].map((id) => ({ id, next: (b: Book | null) => ({ ...b!, shelf }) })))
    await log.apply(preview, { label: 'move', confirmed: true })
  }
  return { books, log, move }
}

describe('undoLatestWhole and redoRecorded', () => {
  it('undoes the newest action and makes it again', async () => {
    const { books, log, move } = library()
    await move(2)
    const undone = await undoLatestWhole(log)
    expect(undone.status).toBe('done')
    expect(books.get('b1')!.shelf).toBe(1)
    const again = await redoRecorded(log, undone.status === 'done' ? undone.record : undefined)
    expect(again).toMatchObject({ status: 'done', record: { label: 'move' } })
    expect([...books.values()].map((b) => b.shelf)).toEqual([2, 2])
  })

  it('writes nothing when one item changed since', async () => {
    const { books, log, move } = library()
    await move(2)
    books.set('b2', { title: 'Dune', shelf: 9 })
    expect(await undoLatestWhole(log)).toEqual({ status: 'changed' })
    expect(books.get('b1')!.shelf).toBe(2)

    books.set('b2', { title: 'Dune', shelf: 2 })
    const undone = await undoLatestWhole(log)
    books.set('b1', { title: 'Emma', shelf: 7 })
    expect(await redoRecorded(log, undone.status === 'done' ? undone.record : undefined)).toEqual({ status: 'changed' })
    expect(books.get('b2')!.shelf).toBe(1)
  })

  it('says when there is nothing to do', async () => {
    const { log } = library()
    expect(await undoLatestWhole(log)).toEqual({ status: 'nothing' })
    expect(await redoRecorded(log, undefined)).toEqual({ status: 'nothing' })
  })
})

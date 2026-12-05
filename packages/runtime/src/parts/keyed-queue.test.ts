import { describe, expect, it } from 'vitest'
import { createKeyedQueue, serializeByKey } from './keyed-queue'

const gate = (): { promise: Promise<void>; open: () => void } => {
  let open!: () => void
  const promise = new Promise<void>((r) => { open = r })
  return { promise, open }
}

describe('keyed queue', () => {
  it('runs tasks of one key in order and keys together; a failure does not stop the next', async () => {
    const q = createKeyedQueue()
    const log: string[] = []
    const g = gate()
    const a1 = q.run('a', async () => { log.push('a1 start'); await g.promise; log.push('a1 end') })
    const a2 = q.run('a', async () => { log.push('a2') })
    const b = q.run('b', async () => { log.push('b') })
    await b
    expect(log).toEqual(['a1 start', 'b'])
    expect(q.pending('a')).toBe(2)
    expect(q.pending()).toBeGreaterThanOrEqual(2)
    g.open()
    await Promise.all([a1, a2])
    expect(log).toEqual(['a1 start', 'b', 'a1 end', 'a2'])
    const bad = q.run('a', () => { throw new Error('x') })
    const after = q.run('a', () => 'ran')
    await expect(bad).rejects.toThrow('x')
    await expect(after).resolves.toBe('ran')
    await q.idle()
    expect(q.pending()).toBe(0)
  })

  it('idle waits for tasks queued while waiting', async () => {
    const q = createKeyedQueue()
    let done = false
    void q.run('k', async () => { void q.run('k', async () => { await Promise.resolve(); done = true }) })
    await q.idle('k')
    expect(done).toBe(true)
  })
})

describe('serialize by key', () => {
  class Svc {
    log: string[] = []
    gate: Promise<void> | undefined
    async step(id: string, tag: string): Promise<string> { this.log.push(`${tag} start`); await this.gate; this.log.push(`${tag} end`); return `${id}:${tag}` }
    async both(id: string): Promise<string> { return `${await this.step(id, 'inner')}` }
    read(id: string): string { return `read ${id}` }
    total(): number { return this.log.length }
  }
  it('queues per first-argument key, never queues listed reads, and a method calling another on itself does not wait on itself', async () => {
    const svc = new Svc()
    const g = gate()
    svc.gate = g.promise
    const q = serializeByKey(svc, { readOnly: new Set(['read']) })
    const one = q.step('a', '1')
    const two = q.step('a', '2')
    const other = q.step('b', '3')
    expect(q.read('a')).toBe('read a')
    await Promise.resolve()
    expect(svc.log).toEqual(['1 start', '3 start'])
    g.open()
    await Promise.all([one, two, other])
    expect(svc.log.indexOf('1 end')).toBeLessThan(svc.log.indexOf('2 start'))
    await expect(q.both('a')).resolves.toBe('a:inner')
  })
  it('a call with no key runs at once, a custom key function and read-only predicate are honoured, a queue can be shared', async () => {
    const svc = new Svc()
    const queue = createKeyedQueue()
    const q = serializeByKey(svc, { queue, keyOf: (m, args) => (m === 'total' ? undefined : String((args[1] as string)[0])), readOnly: (m) => m === 'read' })
    const g = gate()
    svc.gate = g.promise
    const p1 = q.step('x', 'a1')
    const p2 = q.step('y', 'a2')
    expect(queue.pending()).toBe(2)
    expect(await q.total()).toBe(0)
    g.open()
    await Promise.all([p1, p2])
    expect(svc.log.indexOf('a1 end')).toBeLessThan(svc.log.indexOf('a2 start'))
  })
})

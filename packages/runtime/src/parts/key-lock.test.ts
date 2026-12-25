import { describe, expect, it } from 'vitest'
import { createKeyLock, type KeyLockOptions } from './key-lock'

const store = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const make = (storage: KeyLockOptions['storage']) => createKeyLock({ storage, lockKey: 'lock', records: ['a', 'b'], fields: ['apiKey', 'token'], iterations: 10 })
const stored = (s: ReturnType<typeof store>) => [...s.data.values()].join('\n')

describe('key lock', () => {
  it('passes everything through until a passphrase is set', () => {
    const s = store()
    const lock = make(s)
    lock.storage.setItem('a', '{"apiKey":"sk-1"}')
    expect(lock.state()).toBe('off')
    expect(s.data.get('a')).toBe('{"apiKey":"sk-1"}')
  })

  it('takes the secrets out of storage and hands them back only when unlocked', async () => {
    const s = store()
    s.setItem('a', '{"provider":"openai","apiKey":"sk-secret-1"}')
    const lock = make(s)
    await lock.enable('correct horse')
    expect(stored(s)).not.toContain('sk-secret-1')
    expect(JSON.parse(lock.storage.getItem('a')!)).toEqual({ provider: 'openai', apiKey: 'sk-secret-1' })

    const later = make(s) // a reload
    expect(later.state()).toBe('locked')
    expect(JSON.parse(later.storage.getItem('a')!)).toEqual({ provider: 'openai' })
    expect(await later.unlock('wrong')).toBe(false)
    expect(later.state()).toBe('locked')
    expect(await later.unlock('correct horse')).toBe(true)
    expect(JSON.parse(later.storage.getItem('a')!)).toMatchObject({ apiKey: 'sk-secret-1' })
  })

  it('encrypts later writes, follows removals and refuses a key while locked', async () => {
    const s = store()
    const lock = make(s)
    await lock.enable('pass phrase')
    lock.storage.setItem('a', '{"apiKey":"sk-secret-2"}')
    lock.storage.setItem('b', '{"token":"tk-secret-3","x":1}')
    await lock.flush()
    expect(stored(s)).not.toMatch(/sk-secret-2|tk-secret-3/)
    lock.storage.removeItem('a')
    await lock.flush()

    const later = make(s)
    expect(() => later.storage.setItem('b', '{"apiKey":"sk-new"}')).toThrow(/locked/)
    later.storage.setItem('b', '{"x":2}') // a plain setting may still be saved
    await later.unlock('pass phrase')
    expect(JSON.parse(later.storage.getItem('b')!)).toEqual({ x: 2, token: 'tk-secret-3' })
    expect(later.storage.getItem('a')).toBeNull()
  })

  it('does not overwrite what another tab saved for another record', async () => {
    const s = store()
    const one = make(s)
    await one.enable('pass phrase')
    const two = make(s)
    await two.unlock('pass phrase')
    one.storage.setItem('a', '{"apiKey":"from-one"}')
    await one.flush()
    two.storage.setItem('b', '{"apiKey":"from-two"}')
    await two.flush()
    const later = make(s)
    await later.unlock('pass phrase')
    expect(JSON.parse(later.storage.getItem('a')!)).toEqual({ apiKey: 'from-one' })
    expect(JSON.parse(later.storage.getItem('b')!)).toEqual({ apiKey: 'from-two' })
  })

  it('moves a key saved in plain text by an older tab behind the lock', async () => {
    const s = store()
    const lock = make(s)
    await lock.enable('pass phrase')
    s.setItem('a', '{"apiKey":"sk-late"}')
    const later = make(s)
    await later.unlock('pass phrase')
    expect(stored(s)).not.toContain('sk-late')
    expect(JSON.parse(later.storage.getItem('a')!)).toEqual({ apiKey: 'sk-late' })
  })

  it('puts the keys back when the passphrase is removed', async () => {
    const s = store()
    s.setItem('a', '{"apiKey":"sk-4"}')
    const lock = make(s)
    await lock.enable('pass phrase')
    await lock.disable()
    expect(lock.state()).toBe('off')
    expect(JSON.parse(s.data.get('a')!)).toEqual({ apiKey: 'sk-4' })
    expect(s.data.has('lock')).toBe(false)
  })

  it('forgets the keys without the passphrase and keeps the rest', async () => {
    const s = store()
    s.setItem('a', '{"provider":"openai","apiKey":"sk-5"}')
    await make(s).enable('pass phrase')
    const later = make(s)
    later.forget()
    expect(later.state()).toBe('off')
    expect(JSON.parse(s.data.get('a')!)).toEqual({ provider: 'openai' })
    expect(s.data.has('lock')).toBe(false)
  })

  it('remembers an opened lock for the next page of the same tab, and only for that lock', async () => {
    const s = store()
    const tab = store()
    const page = () => createKeyLock({ storage: s, session: tab, lockKey: 'lock', records: ['a'], fields: ['apiKey'], iterations: 10 })
    s.setItem('a', '{"apiKey":"sk-secret-9"}')
    await page().enable('pass phrase')
    expect(stored(tab)).not.toMatch(/sk-secret-9|pass phrase/)

    const next = page()
    expect(next.state()).toBe('locked')
    expect(await next.resume()).toBe(true)
    expect(JSON.parse(next.storage.getItem('a')!)).toEqual({ apiKey: 'sk-secret-9' })

    // another tab remembers nothing
    expect(await createKeyLock({ storage: s, session: store(), lockKey: 'lock', records: ['a'], fields: ['apiKey'] }).resume()).toBe(false)

    // the lock was set again elsewhere: what this tab remembers no longer opens it
    const elsewhere = createKeyLock({ storage: s, lockKey: 'lock', records: ['a'], fields: ['apiKey'], iterations: 10 })
    elsewhere.forget()
    await elsewhere.enable('another one')
    expect(await page().resume()).toBe(false)
  })

  it('forgets what a tab remembers when the lock is removed or the keys forgotten', async () => {
    for (const leave of ['disable', 'forget'] as const) {
      const s = store()
      const tab = store()
      const lock = createKeyLock({ storage: s, session: tab, lockKey: 'lock', records: ['a'], fields: ['apiKey'], iterations: 10 })
      await lock.enable('pass phrase')
      expect(tab.data.size).toBe(1)
      await lock[leave]()
      expect(tab.data.size).toBe(0)
    }
  })
})

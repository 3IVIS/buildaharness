// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { deleteStoredKeys } from './delete-chat-data'
import { keyLock, KEY_LOCK_KEY, KEY_RECORDS } from './shared-ui/key-lock'

afterEach(() => { keyLock.forget(); localStorage.clear(); sessionStorage.clear() })

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : [])
const code = sources(resolve(__dirname))
/** The string a constant stands for, wherever in the app it is declared. */
const constant = (name: string): string | undefined => code.map((t) => new RegExp(`\\bconst ${name} = '([^']+)'`).exec(t)?.[1]).find(Boolean)

/** Every storage key that the app writes a connection or a token under, read from the source. */
function keyRecordsInSource(): string[] {
  const found = new Set<string>()
  for (const text of code) {
    for (const m of text.matchAll(/'((?:aielia|buildaharness)[\w.-]*(?:\.connection|\.tool-servers|\.config))'/g)) found.add(m[1]!)
    for (const m of text.matchAll(/(?:keyStorage\.setItem\(|saveOwnConnection\(keyStorage, |pageConnection\()([A-Z][A-Z_]+)/g)) {
      const value = constant(m[1]!)
      expect(value, `the key ${m[1]} is not a plain constant`).toBeDefined()
      found.add(value!)
    }
  }
  return [...found]
}

describe('the records that hold a key or a token', () => {
  it('are all listed, so a new screen cannot be left out of the lock or of "delete everything"', () => {
    const found = keyRecordsInSource()
    expect(found.length).toBeGreaterThanOrEqual(6)
    for (const key of found) expect(KEY_RECORDS, key).toContain(key)
  })

  it('are all removed by "delete everything", with the marks of the copies', () => {
    for (const key of KEY_RECORDS) localStorage.setItem(key, JSON.stringify({ provider: 'openrouter', apiKey: 'sk-secret', authToken: 't' }))
    for (const key of ['aielia.settings-shared', 'aielia-plan.settings-shared', 'aielia-routines.settings-shared']) localStorage.setItem(key, '1')
    localStorage.setItem('unrelated', 'kept')
    deleteStoredKeys()
    expect(Object.keys(localStorage)).toEqual(['unrelated'])
  })

  it('take the passphrase lock and the keys kept behind it with them', async () => {
    localStorage.setItem('aielia-plan.connection', JSON.stringify({ provider: 'openrouter', apiKey: 'sk-secret' }))
    await keyLock.enable('a long passphrase')
    await keyLock.flush()
    expect(localStorage.getItem(KEY_LOCK_KEY)).not.toBeNull()
    deleteStoredKeys()
    await keyLock.flush()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })
})

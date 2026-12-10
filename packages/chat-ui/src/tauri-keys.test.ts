/** The desktop page never holds a saved key: it is moved into the keychain once and stood for by a placeholder. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FileSystemAdapter, type FsBackend } from '@buildaharness/runtime'
import { createMemoryAdapterArticleStore } from '@buildaharness/aielia'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { editedSecret, isStoredSecret } from './stored-secret'
import { keychainGithubToken } from './write/desktop-platform'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))

const { TauriConfigStore } = await import('./tauri-config-store')

function backend(): FsBackend {
  const files = new Map<string, string>()
  return {
    async readTextFile(path) { return files.get(path) },
    async writeTextFile(path, contents) { files.set(path, contents) },
    async removeFile(path) { files.delete(path) },
    async mkdir() {},
    async readDir() { return [] },
  }
}

/** A keychain in memory behind the commands the page can call: it can store, delete and answer "is there one", never read. */
const keychain = new Map<string, string>()
let refuse = false
function command(name: string, args: { name?: string; secret?: string } = {}): Promise<unknown> {
  const account = args.name ?? 'apiKey'
  if (name.startsWith('keychain_set')) {
    if (refuse) return Promise.reject(new Error('no keyring'))
    keychain.set(account, args.secret as string)
    return Promise.resolve()
  }
  if (name.startsWith('keychain_has')) return Promise.resolve(keychain.has(account))
  if (name.startsWith('keychain_delete')) {
    keychain.delete(account)
    return Promise.resolve()
  }
  return Promise.reject(new Error(`unexpected command ${name}`))
}

beforeEach(() => {
  keychain.clear()
  refuse = false
  invokeMock.mockImplementation(command)
})

async function seeded(value: Record<string, unknown>) {
  const fs = backend()
  const raw = new FileSystemAdapter({ backend: fs, baseDir: '/data', namespace: 'config' })
  await raw.set('settings', value)
  return { store: new TauriConfigStore({ backend: fs, baseDir: '/data' }), file: async () => (await raw.get('settings')) as Record<string, unknown> }
}

describe('keys saved by an earlier version', () => {
  it('moves the proxy token and the search key into the keychain once, and gives the page placeholders', async () => {
    const { store, file } = await seeded({ llmBackend: 'proxy', authToken: 'jwt-secret', braveApiKey: 'brave-secret', model: 'm' })
    const loaded = await store.load()
    expect(loaded).toEqual({ llmBackend: 'proxy', model: 'm', authToken: 'keychain:authToken', braveApiKey: 'keychain:braveApiKey' })
    expect(await file()).toEqual({ llmBackend: 'proxy', model: 'm' })
    expect([...keychain]).toEqual([['authToken', 'jwt-secret'], ['braveApiKey', 'brave-secret']])
    invokeMock.mockClear()
    await store.load()
    expect(invokeMock.mock.calls.some(([c]) => String(c).startsWith('keychain_set'))).toBe(false)
  })

  it('keeps the proxy token and the search key in the file, and usable, when the keychain refuses them', async () => {
    refuse = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { store, file } = await seeded({ authToken: 'jwt-secret' })
    expect(await store.load()).toEqual({ authToken: 'jwt-secret' })
    await store.save({ braveApiKey: 'brave-new' })
    expect(await file()).toEqual({ authToken: 'jwt-secret', braveApiKey: 'brave-new' })
    warn.mockRestore()
  })
})

describe('saving', () => {
  it('leaves a saved key alone when the placeholder is saved back, replaces it when typed over, and deletes it when cleared', async () => {
    keychain.set('apiKey', 'sk-old')
    const { store, file } = await seeded({})
    await store.save({ apiKey: 'keychain:apiKey', model: 'x' })
    expect(keychain.get('apiKey')).toBe('sk-old')
    await store.save({ apiKey: 'sk-new', authToken: 'jwt' })
    expect(keychain.get('apiKey')).toBe('sk-new')
    expect(await file()).toEqual({ model: 'x' })
    await store.save({ authToken: '' })
    expect(keychain.has('authToken')).toBe(false)
    expect((await store.load()).authToken).toBeUndefined()
  })
})

describe('a key field holding a saved key', () => {
  it('takes what is typed beside or over the placeholder, and clears on deletion', () => {
    expect(editedSecret('keychain:apiKey', 'sk-new')).toBe('sk-new')
    expect(editedSecret('keychain:apiKey', 'keychain:apiKeysk')).toBe('sk')
    expect(editedSecret('keychain:apiKey', 'keychain:apiKe')).toBe('')
    expect(editedSecret('keychain:apiKey', '')).toBe('')
    expect(editedSecret('typed', 'typed more')).toBe('typed more')
    expect(editedSecret(undefined, 'a')).toBe('a')
    expect(isStoredSecret('sk-keychain:apiKey')).toBe(false)
  })
})

describe('the GitHub token Write keeps', () => {
  it('lives in the keychain, and one saved earlier is moved over the first time it is read', async () => {
    const inner = createMemoryAdapterArticleStore(new InMemoryAdapter())
    await inner.setSetting('writer:github-token', 'ghp_old')
    const store = keychainGithubToken(inner, command as never)
    expect(await store.getSetting('writer:github-token')).toBe('keychain:githubToken')
    expect(keychain.get('githubToken')).toBe('ghp_old')
    expect(await inner.getSetting('writer:github-token')).toBe('')
    await store.setSetting('writer:github-token', 'ghp_new')
    expect(keychain.get('githubToken')).toBe('ghp_new')
    await store.setSetting('writer:github-token', '')
    expect(await store.getSetting('writer:github-token')).toBe('')
    await store.setSetting('writer:model-chat', 'm')
    expect(await inner.getSetting('writer:model-chat')).toBe('m')
  })
})

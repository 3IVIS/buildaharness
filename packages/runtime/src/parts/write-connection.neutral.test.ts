// A second app's model connection from `own_connection` and `write_connection`, shown on a recipe box: it shares nothing with Write but the parts.
import type { ChatOptions, ILLMClient } from '../llm-client'
import { withCallType } from './capped-client'
import { connectionConfigKeys, loadConnection, saveConnection, type ConnectionStorage } from './own-connection'
import { createWriteConnection, type WriteConnectionOptions } from './write-connection'

type KitchenPermissions = { spendCapUsd?: number; mayOrderGroceries: boolean }

const settings = () => {
  const data = new Map<string, unknown>()
  return { data, getSetting: async (k: string) => data.get(k), setSetting: async (k: string, v: unknown) => { data.set(k, v) } }
}
const storage = (): ConnectionStorage => {
  const data = new Map<string, string>()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}
/** Every call costs one dollar, as reported by the backend. */
const llm = {
  callChatSync: async (_m: unknown, o?: ChatOptions) => { o?.onUsage?.({ inputTokens: 10, outputTokens: 5, costUsd: 1 }); return 'soup' },
} as unknown as ILLMClient
const ask = [{ role: 'user' as const, content: 'what can I cook?' }]

const recipeBox = (store: ReturnType<typeof settings>, over: Partial<WriteConnectionOptions<KitchenPermissions>> = {}) => {
  let permissions: KitchenPermissions = { mayOrderGroceries: false }
  return createWriteConnection<KitchenPermissions>({
    store, llm, backend: 'anthropic', defaults: { chat: 'cook', auto: 'sorter' }, suggestions: [],
    keys: { chat: 'recipes:chat', auto: 'recipes:auto', spend: { total: 'recipes:usd', byType: 'recipes:by-type' } },
    loadPermissions: async () => permissions, savePermissions: async (p) => { permissions = p },
    ...over,
  })
}

describe('a second app over the connection parts', () => {
  it('keeps its own key and provider, apart from another screen', () => {
    const kept = storage()
    saveConnection(kept, 'recipes.connection', { provider: 'openai', apiKey: ' k1 ' })
    expect(connectionConfigKeys(loadConnection(kept, 'recipes.connection'))).toMatchObject({ llmBackend: 'openai', apiKey: 'k1' })
    expect(loadConnection(kept, 'garden.connection')).toBeUndefined()
  })

  it('needs no repository token key and offers no way to keep a token', async () => {
    const conn = await recipeBox(settings(), { keepGithubToken: true })
    expect([conn.githubToken(), conn.setGithubToken]).toEqual([undefined, undefined])
  })

  it('counts its spend under its own keys, so a shared store does not mix two apps', async () => {
    const store = settings()
    await (await recipeBox(store)).llm.callChatSync(ask)
    expect(store.data.get('recipes:usd')).toBe(1)
    const other = await recipeBox(store, { keys: { chat: 'g:chat', auto: 'g:auto', spend: { total: 'garden:usd', byType: 'garden:by-type' } } })
    expect(other.spentUsd()).toBe(0)
    expect((await recipeBox(store)).spentUsd()).toBe(1)
    // control: without keys of their own two apps read one total
    const plain = { chat: 'a', auto: 'b' }
    await (await recipeBox(store, { keys: plain })).llm.callChatSync(ask)
    expect((await recipeBox(store, { keys: { chat: 'c', auto: 'd' } })).spentUsd()).toBe(1)
  })

  it('counts by call type only when asked to, and still stops at the cap', async () => {
    const typed = await recipeBox(settings(), { callTypes: {} })
    await typed.permissions.set({ spendCapUsd: 1, mayOrderGroceries: false })
    await withCallType(typed.llm, 'suggest').callChatSync(ask)
    expect(typed.spendByType()).toEqual([{ id: 'suggest', usd: 1, calls: 1 }])
    await expect(typed.llm.callChatSync(ask)).rejects.toThrow(/spending cap/)
    expect(typed.modelError()).toMatch(/spending cap/)
    // control: the default counts the call in the total only, as before
    const plain = await recipeBox(settings())
    await withCallType(plain.llm, 'suggest').callChatSync(ask)
    expect([plain.spentUsd(), plain.spendByType()]).toEqual([1, []])
  })
})

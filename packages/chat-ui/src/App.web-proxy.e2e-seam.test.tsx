import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createScriptedLLMClient } from '@buildaharness/aielia'
import { App } from './App'
import { setAssistantTestHooks } from './assistant-test-hooks'
import { resetUserUrls } from './user-urls'
import { createInMemoryFsBackend } from './e2e/in-memory-fs-backend'

/**
 * W5 of the internal plan: `webBackend: 'proxy'` routes web_search/
 * fetch_url through a configured @buildaharness/proxy instead of calling Brave/the target URL
 * directly from the browser (which fails with CORS in a real browser — see createWebTools's doc
 * comment in App.tsx). Extends the B1 seam (App.e2e-seam.test.tsx) the same
 * way: a real PersonalAssistant runs a real turn() against a scripted ILLMClient; here the global
 * `fetch` is also stubbed to stand in for the proxy's `/web/search` and `/web/fetch` routes.
 */

const STORAGE_KEY = 'buildaharness.personal-assistant.config'
const PROXY_URL = 'http://proxy.test'
const AUTH_TOKEN = 'test-bearer-token'
const RESULT_URL = 'https://example.com/page'

const SCRIPT = () => ({
  responses: [
    { content: '', toolCalls: [{ id: 't1', name: 'web_search', input: { query: 'buildaharness' } }] },
    { content: '', toolCalls: [{ id: 't2', name: 'fetch_url', input: { url: RESULT_URL } }] },
    'The page says hello.',
  ],
  streamChunks: ['The page says hello.'],
})

interface RecordedCall {
  path: string
  authHeader: string | null
  body: unknown
}

/** Stubs global fetch to answer /web/search and /web/fetch like the real proxy routes would, recording every call's path/auth header/body for assertions. */
function installWebProxyFetchMock(): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const path = url.replace(PROXY_URL, '')
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      const authHeader = ((init?.headers as Record<string, string> | undefined) ?? {})['Authorization'] ?? null
      calls.push({ path, authHeader, body })

      if (path === '/web/search') {
        return new Response(
          JSON.stringify({ results: [{ title: 'Example', url: RESULT_URL, snippet: 'an example page', fetchTag: 'signed-tag-abc' }] }),
          { status: 200 },
        )
      }
      if (path === '/web/grant') return new Response(JSON.stringify({ fetchTag: 'granted-tag' }), { status: 200 })
      if (path === '/web/fetch') {
        return new Response(JSON.stringify({ text: 'the page says hello', finalUrl: RESULT_URL, truncated: false }), { status: 200 })
      }
      return new Response(JSON.stringify({ error: `unexpected proxy call to ${path}` }), { status: 404 })
    }),
  )
  return calls
}

function installSeam(): void {
  setAssistantTestHooks({
    makeLlmClient: () => createScriptedLLMClient(SCRIPT()),
    makeFsBackend: () => createInMemoryFsBackend({}),
  })
}

async function sendAndReadReply(message: string): Promise<string> {
  const user = userEvent.setup()
  const { container } = render(<App />)
  const input = await screen.findByPlaceholderText('Message Aielia…')

  await user.type(input, message)
  await user.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(
    async () => {
      const retry = screen.queryByRole('button', { name: /retry/i })
      if (retry) await user.click(retry)
      expect(screen.getByTestId('proposer-kind')).toBeInTheDocument()
    },
    { timeout: 10000 },
  )

  const bubbles = container.querySelectorAll('.bubble__content--markdown')
  return bubbles.length > 0 ? (bubbles[bubbles.length - 1].textContent ?? '').trim() : ''
}

describe('App — webBackend "proxy"', () => {
  afterEach(() => {
    cleanup()
    resetUserUrls()
    setAssistantTestHooks(null)
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('web_search then fetch_url both route through the proxy with the bearer token and fetch tag', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        llmBackend: 'proxy',
        oneLoopMode: 'disabled',
        enableWeb: true,
        webBackend: 'proxy',
        proxyUrl: PROXY_URL,
        authToken: AUTH_TOKEN,
        braveApiKey: 'test-brave-key',
      }),
    )
    const calls = installWebProxyFetchMock()
    installSeam()

    const reply = await sendAndReadReply('search for buildaharness and read the top result')

    expect(reply).toBe('The page says hello.')

    const searchCall = calls.find((c) => c.path === '/web/search')
    expect(searchCall?.authHeader).toBe(`Bearer ${AUTH_TOKEN}`)
    expect(searchCall?.body).toEqual({ query: 'buildaharness', braveApiKey: 'test-brave-key' })

    const fetchCall = calls.find((c) => c.path === '/web/fetch')
    expect(fetchCall?.authHeader).toBe(`Bearer ${AUTH_TOKEN}`)
    expect(fetchCall?.body).toEqual({ url: RESULT_URL, fetchTag: 'signed-tag-abc' })

    // Never a /web/grant call: the fetched URL came straight from the search result, so its
    // fetchTag is already stashed — no need to mint a fresh one.
    expect(calls.some((c) => c.path === '/web/grant')).toBe(false)
  })

  const GRANT_CONFIG = JSON.stringify({ llmBackend: 'proxy', oneLoopMode: 'disabled', enableWeb: true, webBackend: 'proxy', proxyUrl: PROXY_URL, authToken: AUTH_TOKEN })
  const FETCH_ONLY_SCRIPT = () => ({
    responses: [{ content: '', toolCalls: [{ id: 't1', name: 'fetch_url', input: { url: RESULT_URL } }] }, 'done.'],
    streamChunks: ['done.'],
  })

  it('a URL the user typed is granted a fetch tag', async () => {
    localStorage.setItem(STORAGE_KEY, GRANT_CONFIG)
    const calls = installWebProxyFetchMock()
    setAssistantTestHooks({ makeLlmClient: () => createScriptedLLMClient(FETCH_ONLY_SCRIPT()), makeFsBackend: () => createInMemoryFsBackend({}) })
    await sendAndReadReply(`please read ${RESULT_URL}`)
    expect(calls.find((c) => c.path === '/web/grant')?.body).toEqual({ url: RESULT_URL })
    expect(calls.find((c) => c.path === '/web/fetch')?.body).toEqual({ url: RESULT_URL, fetchTag: 'granted-tag' })
  })

  it('a URL the model chose on its own is never granted (no open relay through /web/grant)', async () => {
    localStorage.setItem(STORAGE_KEY, GRANT_CONFIG)
    const calls = installWebProxyFetchMock()
    setAssistantTestHooks({ makeLlmClient: () => createScriptedLLMClient(FETCH_ONLY_SCRIPT()), makeFsBackend: () => createInMemoryFsBackend({}) })
    await sendAndReadReply('what is on the example page')
    expect(calls.some((c) => c.path === '/web/grant')).toBe(false)
    expect(calls.some((c) => c.path === '/web/fetch')).toBe(false)
  })

  it('webBackend "direct" (default) is unaffected: the proxy is never called, and neither tool touches the real network (both are intercepted here)', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ llmBackend: 'proxy', oneLoopMode: 'disabled', enableWeb: true, proxyUrl: PROXY_URL, authToken: AUTH_TOKEN }))
    // The search goes through the global fetch (Brave); this stub refuses it, so a failed web_search is a tool error, not a crash.
    const fetched = vi.fn().mockRejectedValue(new Error('no network in tests'))
    vi.stubGlobal('fetch', fetched)
    // fetch_url does not use the global fetch in Node: it connects through the pinned transport of node:https after a DNS check. Both are
    // intercepted, so the test never reaches the real host, and what it asks for is recorded.
    const builtin = (id: string): any => (process as unknown as { getBuiltinModule: (id: string) => unknown }).getBuiltinModule(id)
    const connects: string[] = []
    const refuse = (kind: string) => (...args: unknown[]): never => {
      const first = args[0] as { hostname?: string; host?: string } | string | URL
      connects.push(`${kind} ${typeof first === 'string' ? first : first instanceof URL ? first.hostname : (first.hostname ?? first.host ?? '')}`)
      throw new Error('no network in tests')
    }
    vi.spyOn(builtin('node:https'), 'request').mockImplementation(refuse('https') as never)
    vi.spyOn(builtin('node:http'), 'request').mockImplementation(refuse('http') as never)
    vi.spyOn(builtin('node:dns/promises'), 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    installSeam()

    // The address is typed: the search fails here, and an address neither typed nor returned by a search would wait for a yes.
    const reply = await sendAndReadReply(`search for buildaharness and read ${RESULT_URL}`)
    expect(reply.length).toBeGreaterThan(0)

    // the only global fetch is the direct search to Brave, never the proxy
    expect(fetched.mock.calls.map((c) => String(c[0]))).toEqual(['https://api.search.brave.com/res/v1/web/search?q=buildaharness&count=5'])
    // fetch_url asked the real host through the pinned transport, which was intercepted: no byte left the machine, and no proxy path was used
    expect(connects.every((c) => c === 'https example.com')).toBe(true)
    expect(connects.length).toBeGreaterThan(0)
  })
})

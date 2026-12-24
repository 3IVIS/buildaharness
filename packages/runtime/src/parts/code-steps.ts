// The steps of a stored run that are done by code, as registered nodes (NodeHost): read a page, say whether a text
// changed since the last run, search the web, tell the person, keep a note. Addresses, queries, messages and titles
// come from the step's `config`, which the person wrote; an earlier step's output is only ever data in `input`, so no
// page or model can choose where a step goes. What the steps return from the web is raw outside text: wrap it before a
// model reads it. No Node imports: DNS, transport, storage and delivery are ports.
import type { NodeHost } from '../node-host'
import type { MemoryAdapter } from '../memory/adapter'
import {
  fetchTextSafely,
  formatSearchResults,
  PrivateNetworkTargetError,
  UnsupportedContentTypeError,
  type DnsResolver,
  type WebSearchResult,
} from '../web'
import { fingerprintPassage } from './source-passages'
import { diffLines } from './versions'

export interface FunctionNode {
  /** Running it again after an interruption does no harm. */
  rerunSafe: boolean
  run(input: Record<string, unknown>, config: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>>
}

/** Plain functions as the registered nodes of a flow, by node id. */
export function createFunctionNodes(nodes: Record<string, FunctionNode>): NodeHost {
  const find = (id: string) => (Object.prototype.hasOwnProperty.call(nodes, id) ? nodes[id] : undefined)
  return {
    check: (spec) =>
      ((spec as { nodes?: { type?: string; node_id?: string }[] }).nodes ?? [])
        .filter((n) => n.type === 'registered_node' && !find(n.node_id ?? ''))
        .map((n) => `this place cannot do the step "${n.node_id}"`),
    describe: (id) => {
      const node = find(id)
      return node && { fingerprint: id, rerunSafe: node.rerunSafe }
    },
    run: async ({ nodeId, input, config, signal }) => {
      const node = find(nodeId)
      if (!node) throw new Error(`this place cannot do the step "${nodeId}"`)
      return node.run(input, config, signal)
    },
  }
}

export interface CodeStepPorts {
  /** Absent where pages cannot be read. */
  web?: { resolve: DnsResolver; fetch?: typeof fetch; userAgent?: string }
  search?: (query: string) => Promise<WebSearchResult[]>
  /** Where the fingerprint of what was last seen is kept, between runs. */
  seen?: Pick<MemoryAdapter, 'get' | 'set'>
  /** False for a trial run: compare, and leave what was seen as it is. */
  remember?: boolean
  /** Asked only when the text differs and the step has `about`: did the part it names change? (see model_steps) */
  partChanged?: (question: { about: string; before: string; after: string }, signal: AbortSignal) => Promise<boolean>
  /** For a trial run that should show what a change leads to: `changedSince` answers yes and says it was assumed. */
  assumeChanged?: boolean
  runId: string
  /** Keeps apart what different lists of steps have seen and noted. */
  scope: string
  notify?: (note: { message: string; text: string }) => Promise<void>
  /** Called again with the same id if the run is carried on after a crash: write over, do not add. */
  saveNote?: (note: { id: string; title: string; text: string }) => Promise<void>
}

export type CodeSteps = Record<'fetchPage' | 'changedSince' | 'webSearch' | 'notify' | 'saveNote', FunctionNode>

/** The most of an earlier text that is kept to compare with. */
const KEPT_CHARS = 20_000
const DIFF_CHARS = 1000

/** The lines and sentences that differ, one per line, marked "- " (gone) and "+ " (new). Bounded, and cut at a whole line. */
function changedLines(before: string, after: string): string {
  const units = (text: string) => text.split(/\n+|(?<=[.!?])\s+/).map((t) => t.trim()).filter(Boolean).map((t) => t.slice(0, 300)).join('\n')
  let out = ''
  for (const line of diffLines(units(before), units(after))) {
    if (line.type === 'same') continue
    const next = `${out && '\n'}${line.type === 'add' ? '+' : '-'} ${line.text}`
    if (out.length + next.length > DIFF_CHARS) return `${out}\n…`
    out += next
  }
  return out
}

const required = (config: Record<string, unknown>, name: string): string => {
  const value = config[name]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`the step has no ${name}`)
  return value
}

const need = <T>(port: T | undefined, what: string): T => {
  if (port === undefined) throw new Error(`${what} is not available here`)
  return port
}

/** The text of an earlier step's output: its `text`, or the output as JSON. */
const textOf = (value: unknown): string => {
  const text = (value as { text?: unknown } | null)?.text
  return typeof text === 'string' ? text : typeof value === 'string' ? value : JSON.stringify(value)
}

/** The outputs given to a step, in the order named, leaving out those of skipped steps. */
const allText = (input: Record<string, unknown>): string =>
  Object.values(input).filter((v) => v !== undefined && v !== null).map(textOf).join('\n\n')

/** One more try, unless asking again cannot help. */
async function retriedOnce<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (signal.aborted || error instanceof PrivateNetworkTargetError || error instanceof UnsupportedContentTypeError) throw error
    return work()
  }
}

export function createCodeSteps(ports: CodeStepPorts): CodeSteps {
  return {
    fetchPage: {
      rerunSafe: true,
      run: async (_input, config, signal) => {
        const url = required(config, 'url')
        const web = need(ports.web, 'reading web pages')
        return retriedOnce(signal, async () => {
          const page = await fetchTextSafely({ url, resolve: web.resolve, fetch: web.fetch, userAgent: web.userAgent, signal })
          // an error page is not the page: comparing or summarising it would mislead
          if (page.status >= 400) throw new Error(`the page answered HTTP ${page.status}`)
          // HTML arrives here as markdown already
          return { url: page.finalUrl, text: page.text, ...(page.truncated && { truncated: true }) }
        })
      },
    },
    // `yes` means the text differs from the last run's; the first run has nothing to differ from and says no. With `about`,
    // a differing text is shown to the model, which says whether that part changed
    changedSince: {
      rerunSafe: true,
      run: async (input, config, signal) => {
        const key = `seen:${ports.scope}/${required(config, 'key')}`
        const store = need(ports.seen, 'remembering between runs')
        if (input.input === undefined) throw new Error('there is nothing to compare: the earlier step gave no output')
        const text = textOf(input.input)
        const now = fingerprintPassage(text)
        type Kept = { runId: string; now: string; before?: string; text?: string; beforeText?: string }
        const stored = (await store.get(key)) as Kept | null | undefined
        // a run carried on after a crash compares with what it compared with the first time
        const before = stored?.runId === ports.runId ? stored.before : stored?.now
        const beforeText = stored?.runId === ports.runId ? stored.beforeText : stored?.text
        const kept = text.slice(0, KEPT_CHARS)
        let yes = before !== undefined && before !== now
        const about = typeof config.about === 'string' ? config.about.trim() : ''
        // a difference the model cannot be shown (no earlier text kept, or past the kept length) is reported, not guessed away
        if (yes && about && beforeText !== undefined && beforeText !== kept) {
          yes = await need(ports.partChanged, 'judging which part changed')({ about, before: beforeText, after: kept }, signal)
        }
        // after the question: a run that could not get an answer has seen nothing
        if (ports.remember !== false) {
          await store.set(key, { runId: ports.runId, now, text: kept, ...(before !== undefined && { before }), ...(beforeText !== undefined && { beforeText }) })
        }
        const first = before === undefined
        // `yes`, `assumed` and the difference come first, so a clipped record still shows them
        if (ports.assumeChanged && !yes) return { yes: true, assumed: true, first, text }
        const changed = yes && beforeText !== undefined ? { diff: changedLines(beforeText, kept), before: beforeText } : {}
        return { yes, first, ...changed, text }
      },
    },
    webSearch: {
      rerunSafe: true,
      run: async (_input, config, signal) => {
        const query = required(config, 'query')
        const search = need(ports.search, 'web search')
        const found = await retriedOnce(signal, () => search(query))
        const results = typeof config.maxResults === 'number' ? found.slice(0, config.maxResults) : found
        return { query, results, text: formatSearchResults(results) }
      },
    },
    notify: {
      rerunSafe: true,
      run: async (input, config) => {
        const note = { message: required(config, 'message'), text: allText(input) }
        await need(ports.notify, 'notifying')(note)
        return note
      },
    },
    saveNote: {
      rerunSafe: true,
      run: async (input, config) => {
        const note = { id: `${ports.runId}/${required(config, 'key')}`, title: required(config, 'noteTitle'), text: allText(input) }
        await need(ports.saveNote, 'keeping notes')(note)
        return note
      },
    },
  }
}

// What the page lets the box do with files and the model. These checks hold even if the code in the box is fully taken over:
// files stay inside the app's two folders, a file the person added is never overwritten or removed, nothing is written or asked
// outside a run the person started, only the moves the person was shown and said yes to are made, and only the page says which
// model is asked.
import type { ChatMessage, FsBackend, ILLMClient } from '@buildaharness/runtime'
import { FS_METHODS } from './protocol'

export interface GuardRules {
  fs: FsBackend
  /** The folders holding the person's copies, and the folder of the app's own records. */
  folders: string[]
  dataDir: string
  /** The only files the app may write among the person's: its report files, and only while they hold a report it wrote. */
  reports: string[]
  client: () => Promise<ILLMClient>
}

export const LIMITS = { pathChars: 400, fileChars: 2_000_000, dataChars: 20_000_000, writes: 10_000, promptChars: 400_000, answerTokens: 8000 } as const

/** The first line of every report the app writes (the runtime's report part; a test holds the two equal). */
export const REPORT_MARKER = '<!-- report: written by the app, replaced on each run -->'

export interface Move { from: string; to: string }
/** What one run the person started may do beyond reading. */
export interface Allowed { model?: boolean; moves?: Move[] }

const refuse = (what: string): never => { throw new Error(`The page refused: ${what}`) }

export function createGuard(rules: () => GuardRules): {
  call(method: string, args: unknown[]): Promise<unknown>
  /** A run the person started begins. `moves` are those they were shown and said yes to: each is made at most once. */
  open(allowed: Allowed): void
  close(): void
} {
  let run: { model: boolean; moves: Map<string, string> } | undefined
  let written = 0
  let writes = 0
  // changes are made one at a time, so a check and the change it allows cannot be split by another request
  let queue: Promise<unknown> = Promise.resolve()

  const inside = (path: unknown, roots: string[]): boolean => typeof path === 'string' && roots.some((r) => path === r || path.startsWith(`${r}/`))
  const clean = (path: unknown): string => {
    const r = rules()
    if (typeof path !== 'string' || path.length > LIMITS.pathChars || /[\0\\]/.test(path)) return refuse('that is not a file name')
    if (!path.startsWith('/') || path.slice(1).split('/').some((part) => part === '' || part === '.' || part === '..')) return refuse('that is not a file name')
    if (!inside(path, [...r.folders, r.dataDir])) return refuse('a file outside the app’s folders')
    return path
  }
  /** A report file, or the temporary file it is written through. */
  const temporary = (report: string): string => `${report.slice(0, report.lastIndexOf('/'))}/.${report.slice(report.lastIndexOf('/') + 1)}.tmp`
  const isReport = (path: string): boolean => rules().reports.some((r) => /\.(md|txt)$/.test(r) && (path === r || path === temporary(r)))
  /** Absent, or a report the app wrote: anything else there is the person's. */
  const replaceable = async (path: string): Promise<boolean> => {
    const info = await rules().fs.stat?.(path)
    if (!info) return true
    return !info.isDirectory && ((await rules().fs.readTextFile(path)) ?? '').startsWith(REPORT_MARKER)
  }

  async function change(method: (typeof FS_METHODS)[number], path: string, args: unknown[], moves: Map<string, string>): Promise<unknown> {
    const r = rules()
    const own = inside(path, [r.dataDir])
    const fs = r.fs as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
    if (typeof fs[method] !== 'function') return refuse('that is not available here')
    if (method === 'mkdir') return fs.mkdir(path)
    if (method === 'writeTextFile' || method === 'createTextFile') {
      const text = args[1]
      if (typeof text !== 'string' || text.length > LIMITS.fileChars) return refuse('that file is too large')
      if (!own && !(isReport(path) && text.startsWith(REPORT_MARKER) && (await replaceable(path)))) return refuse('writing over your files')
      if ((written += text.length) > LIMITS.dataChars || ++writes > LIMITS.writes) return refuse('the app has written too much')
      return fs[method](path, text)
    }
    if (method === 'removeFile') return own || (isReport(path) && (await replaceable(path))) ? fs.removeFile(path) : refuse('removing your files')
    const to = clean(args[1])
    if (own && inside(to, [r.dataDir])) return fs.rename(path, to)
    if (!inside(path, r.folders) || !inside(to, r.folders)) return refuse('moving a file out of your files')
    // a report goes from its temporary file to its name
    if (r.reports.includes(to) && path === temporary(to) && isReport(to) && (await replaceable(to)) && (await replaceable(path))) return fs.rename(path, to)
    if (moves.get(path) !== to) return refuse('moving a file without your yes')
    if (await r.fs.stat?.(to)) return refuse('moving a file onto another')
    moves.delete(path)
    return fs.rename(path, to)
  }

  function file(method: (typeof FS_METHODS)[number], args: unknown[]): Promise<unknown> {
    const path = clean(args[0])
    if (method === 'readTextFile' || method === 'stat' || method === 'readDir') {
      const fs = rules().fs as unknown as Record<string, (p: string) => Promise<unknown>>
      return typeof fs[method] === 'function' ? fs[method](path) : Promise.resolve(refuse('that is not available here'))
    }
    // what may change is settled when the request arrives, not when its turn in the queue comes
    const now = run
    if (!now) return Promise.resolve(refuse('changing files when nothing is running'))
    const done = queue.then(() => change(method, path, args, now.moves))
    queue = done.catch(() => undefined)
    return done
  }

  async function model(args: unknown[]): Promise<string> {
    if (!run?.model) return refuse('asking the model when nothing is running')
    const [messages, options] = args as [unknown, { maxTokens?: unknown; temperature?: unknown } | undefined]
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 4) return refuse('that is not a question for the model')
    let size = 0
    const plain: ChatMessage[] = messages.map((m: { role?: unknown; content?: unknown }) => {
      if ((m?.role !== 'system' && m?.role !== 'user') || typeof m.content !== 'string') return refuse('that is not a question for the model')
      size += m.content.length
      return { role: m.role, content: m.content }
    })
    if (size > LIMITS.promptChars) return refuse('the question for the model is too large')
    // only these two settings, within bounds: the provider, the address and the model are the page's
    const maxTokens = Number.isInteger(options?.maxTokens) ? Math.min(Math.max(options!.maxTokens as number, 1), LIMITS.answerTokens) : LIMITS.answerTokens
    const temperature = typeof options?.temperature === 'number' && options.temperature >= 0 && options.temperature <= 2 ? options.temperature : undefined
    const client = await rules().client()
    return client.callChatSync(plain, { maxTokens, ...(temperature === undefined ? {} : { temperature }) })
  }

  return {
    async call(method, args) {
      if (!Array.isArray(args)) return refuse('that request')
      if (method === 'model') return model(args)
      const name = FS_METHODS.find((m) => `fs.${m}` === method)
      return name ? file(name, args) : refuse('that request')
    },
    open(allowed) { run = { model: allowed.model === true, moves: new Map((allowed.moves ?? []).map((m) => [m.from, m.to])) } },
    close() { run = undefined },
  }
}

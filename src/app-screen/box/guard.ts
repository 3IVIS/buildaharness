// What the page lets the box do with files and the model. These checks hold even if the code in the box is fully taken over:
// files stay inside the app's two folders, a file the person added is never overwritten or removed, nothing moves unless the
// person has just said yes, and only the page says which model is asked.
import type { ChatMessage, FsBackend, ILLMClient } from '@buildaharness/runtime'
import { FS_METHODS } from './protocol'

export interface GuardRules {
  fs: FsBackend
  /** The folders holding the person's copies, and the folder of the app's own records. */
  folders: string[]
  dataDir: string
  /** The only files the app may write among the person's: its report files. */
  reports: string[]
  /** The most files one yes may move. */
  maxMoves: number
  client: () => Promise<ILLMClient>
}

export const LIMITS = { pathChars: 400, fileChars: 2_000_000, dataChars: 20_000_000, promptChars: 400_000, answerTokens: 8000 } as const

const refuse = (what: string): never => { throw new Error(`The page refused: ${what}`) }

export function createGuard(rules: () => GuardRules): { call(method: string, args: unknown[]): Promise<unknown>; allowMoves(on: boolean): void } {
  let moves = 0
  let written = 0

  const inside = (path: unknown, roots: string[]): boolean => typeof path === 'string' && roots.some((r) => path === r || path.startsWith(`${r}/`))
  const clean = (path: unknown): string => {
    const r = rules()
    if (typeof path !== 'string' || path.length > LIMITS.pathChars || /[\0\\]/.test(path)) return refuse('that is not a file name')
    if (!path.startsWith('/') || path.slice(1).split('/').some((part) => part === '' || part === '.' || part === '..')) return refuse('that is not a file name')
    if (!inside(path, [...r.folders, r.dataDir])) return refuse('a file outside the app’s folders')
    return path
  }

  async function file(method: (typeof FS_METHODS)[number], args: unknown[]): Promise<unknown> {
    const r = rules()
    const path = clean(args[0])
    const own = inside(path, [r.dataDir])
    const fs = r.fs as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
    if (typeof fs[method] !== 'function') return refuse('that is not available here')
    if (method === 'readTextFile' || method === 'stat' || method === 'readDir' || method === 'mkdir') return fs[method](path)
    if (method === 'writeTextFile' || method === 'createTextFile') {
      const text = args[1]
      if (typeof text !== 'string' || text.length > LIMITS.fileChars) return refuse('that file is too large')
      if (!own && !r.reports.includes(path)) return refuse('writing over your files')
      if ((written += text.length) > LIMITS.dataChars) return refuse('the app has written too much')
      return fs[method](path, text)
    }
    if (method === 'removeFile') return own ? fs.removeFile(path) : refuse('removing your files')
    const to = clean(args[1])
    if (own && inside(to, [r.dataDir])) return fs.rename(path, to)
    if (!inside(path, r.folders) || !inside(to, r.folders)) return refuse('moving a file out of your files')
    if (moves <= 0) return refuse('moving a file without your yes')
    if (await r.fs.stat?.(to)) return refuse('moving a file onto another')
    moves--
    return fs.rename(path, to)
  }

  async function model(args: unknown[]): Promise<string> {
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
    allowMoves(on) { moves = on ? rules().maxMoves : 0 },
  }
}

// Middleware for the Vercel AI SDK: recall before the model is called, save what was said after. It only calls the public
// interface, so screening and approval apply. Tool calls are recorded with `memory.trackTools`.
import type { LanguageModelMiddleware } from 'ai'
import type { MemoryClient } from './memory.js'
import type { Scope } from './types.js'

type Params = Parameters<NonNullable<LanguageModelMiddleware['transformParams']>>[0]['params']

function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${text.length}`
}

/** The latest thing the person said, and an id that stays the same while the tool loop sends the prompt again. */
function lastSaid(params: Params): { text: string; id: string } | undefined {
  const mine = params.prompt.filter((m) => m.role === 'user')
  const last = mine.at(-1)
  if (!last) return undefined
  const text = last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
  return text ? { text, id: `${mine.length}.${hash(text)}` } : undefined
}

export function memoryMiddleware(
  memory: MemoryClient,
  /** Given by the host, never by the model. `runId` is the conversation. */
  scope: Scope & { runId: string },
  options: { project?: string; budgetChars?: number; onError?: (error: unknown) => void } = {},
): LanguageModelMiddleware {
  const filters = { ...scope }
  const save = async (role: 'user' | 'assistant', content: string, id: string): Promise<void> => {
    try {
      await memory.add([{ role, content, id: `${scope.runId}.${role}.${id}` }], { ...scope, project: options.project })
    } catch (error) {
      options.onError?.(error)
    }
  }
  const saveReply = async (params: Params, reply: string): Promise<void> => {
    const said = lastSaid(params)
    if (reply && said) await save('assistant', reply, `${said.id}.${hash(reply)}`)
  }

  return {
    specificationVersion: 'v4',
    async transformParams({ params }) {
      const said = lastSaid(params)
      if (!said) return params
      await save('user', said.text, said.id)
      const { text } = await memory.buildContext(said.text, { filters, project: options.project, budgetChars: options.budgetChars })
      if (!text) return params
      const at = params.prompt.findIndex((m) => m.role !== 'system')
      return { ...params, prompt: [...params.prompt.slice(0, at), { role: 'system', content: text }, ...params.prompt.slice(at)] }
    },
    async wrapGenerate({ doGenerate, params }) {
      const result = await doGenerate()
      await saveReply(params, result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''))
      return result
    },
    async wrapStream({ doStream, params }) {
      const { stream, ...rest } = await doStream()
      let reply = ''
      return {
        ...rest,
        stream: stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (part.type === 'text-delta') reply += part.delta
              controller.enqueue(part)
            },
            flush: () => saveReply(params, reply),
          }),
        ),
      }
    },
  }
}

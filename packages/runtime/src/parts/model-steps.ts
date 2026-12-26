// The steps of a stored run that a model does, as registered nodes (NodeHost): answer a question about earlier outputs
// (summarise, extract, judge yes or no) and draft a message. The model gets no tools. What to do comes from the step's
// `config`, which the person wrote; every earlier output is wrapped as outside text and is only data. The answer has a
// fixed shape: a failed, unreadable or wrongly shaped answer throws, so it is never taken as "yes". No schema has an
// address or recipient. Pass a capped client (capped_client) to bound what it spends.
import type { ILLMClient, TokenUsage } from '../llm-client'
import { askModel, ModelAnswerError } from './ask-model'
import { needsConnection } from './error-classes'
import type { FunctionNode } from './code-steps'
import { UNTRUSTED_CONTENT_PROMPT, wrapUntrusted } from './untrusted-wrap'

export type ModelTask = 'summarise' | 'extract' | 'judge'

export type ModelStepPrompts = Record<ModelTask | 'write', string>

export const DEFAULT_MODEL_STEP_PROMPTS: ModelStepPrompts = {
  summarise: 'You summarise the material as the instructions ask. Answer with JSON only: {"summary": string}.',
  extract: 'You take from the material what the instructions ask for, and add nothing that is not in it. Answer with JSON only, in the given shape; a value the material does not hold is an empty string.',
  judge: 'You answer the yes/no question in the instructions about the material. If the material does not show that the answer is yes, it is no. Answer with JSON only: {"answer": boolean, "reason": string}.',
  write: 'You draft one message as the instructions ask, from the material. You only write it: you do not choose who receives it and you do not send it. Answer with JSON only: {"subject": string, "body": string}, the subject on one line.',
}

export interface ModelStepPorts {
  client: ILLMClient
  model?: string
  onUsage?: (usage: TokenUsage) => void
  /** Replaces any of the default system prompts. */
  prompts?: Partial<ModelStepPrompts>
  /** The most of one earlier output that is shown; the rest is cut and said to be cut. Default 60,000 characters. */
  maxInputChars?: number
}

export type ModelSteps = Record<'askModel' | 'writeMessage', FunctionNode>

const DEFAULT_MAX_INPUT_CHARS = 60_000

const textField = { type: 'string' }
const shape = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties) })

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

const filled = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined)

const PART_CHANGED_PROMPT =
  'You are given an earlier and a newer version of a text, and the part of it the person watches. Say whether what the text says about ' +
  'that part is different in the newer version. Changes elsewhere, and changes of wording or layout that leave its meaning the same, do not count. ' +
  'Answer with JSON only: {"changed": boolean}.'

/** For `changed_since_last` with `about`: whether the watched part differs. No usable answer throws, so it is never taken as yes or no. */
/** A failed step is read by a person: the errors that are a parser's or the browser's own words are said plainly. A refused
 *  request already says what to do (model-error.ts), and anything else stands as it is. */
async function plainly<T>(answer: Promise<T>): Promise<T> {
  try {
    return await answer
  } catch (error) {
    if (error instanceof ModelAnswerError) throw new Error("The model's answer could not be used: it was not in the expected form. Run it again, or choose another model.")
    if (error instanceof Error && error.name === 'SyntaxError') throw new Error('The model service sent a reply that could not be read. Try again in a moment.')
    const status = (error as { cause?: { status?: number } } | null)?.cause?.status
    if (status === undefined && needsConnection(error)) throw new Error('The model service could not be reached. Check your internet connection, or that your model server is running, and try again.')
    throw error
  }
}

export function createPartJudge(ports: ModelStepPorts): (question: { about: string; before: string; after: string }, signal: AbortSignal) => Promise<boolean> {
  return ({ about, before, after }, signal) =>
    plainly(askModel<boolean>({
      client: ports.client,
      model: ports.model,
      onUsage: ports.onUsage,
      signal,
      schema: shape({ changed: { type: 'boolean' } }),
      system: `${PART_CHANGED_PROMPT}\n\n${UNTRUSTED_CONTENT_PROMPT}\n\nThe part to watch:\n${about}`,
      input: `Earlier version:\n${wrapUntrusted(before)}\n\nNow:\n${wrapUntrusted(after)}`,
      read: (parsed) => {
        const changed = record(parsed)?.changed
        return typeof changed === 'boolean' ? changed : undefined
      },
      onUnusable: 'throw',
    }))
}

export function createModelSteps(ports: ModelStepPorts): ModelSteps {
  const prompts = { ...DEFAULT_MODEL_STEP_PROMPTS, ...ports.prompts }
  const max = ports.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS

  /** The outputs given to the step, in the order named, each wrapped; those of skipped steps are left out. */
  const material = (input: Record<string, unknown>): string => {
    const blocks = Object.values(input)
      .filter((v) => v !== undefined && v !== null)
      .map((value) => {
        const cut = (text: string) => (text.length > max ? `${text.slice(0, max)}\n[cut: ${text.length - max} more characters]` : text)
        const own = record(value)?.text
        const text = typeof own === 'string' ? own : typeof value === 'string' ? value : JSON.stringify(value)
        // a step that compared keeps the earlier text, so that what changed can be said
        const before = record(value)?.before
        return typeof before === 'string'
          ? `Earlier version:\n${wrapUntrusted(cut(before))}\n\nNow:\n${wrapUntrusted(cut(text))}`
          : wrapUntrusted(cut(text))
      })
    return blocks.length ? blocks.join('\n\n') : '(no material)'
  }

  const ask = <T>(
    system: string,
    config: Record<string, unknown>,
    input: Record<string, unknown>,
    signal: AbortSignal,
    schema: Record<string, unknown>,
    read: (answer: Record<string, unknown>) => T | undefined,
  ): Promise<T> => {
    const instructions = filled(config.instructions)
    if (!instructions) throw new Error('the step has no instructions')
    return plainly(askModel<T>({
      client: ports.client,
      model: ports.model,
      onUsage: ports.onUsage,
      signal,
      schema,
      system: `${system}\n\n${UNTRUSTED_CONTENT_PROMPT}\n\nInstructions:\n${instructions}`,
      input: material(input),
      read: (parsed) => {
        const answer = record(parsed)
        return answer && read(answer)
      },
      onUnusable: 'throw',
    }))
  }

  return {
    askModel: {
      rerunSafe: true,
      async run(input, config, signal) {
        const task = config.task
        if (task === 'judge') {
          return ask(prompts.judge, config, input, signal, shape({ answer: { type: 'boolean' }, reason: textField }), (a) =>
            typeof a.answer === 'boolean' ? { yes: a.answer, text: typeof a.reason === 'string' ? a.reason : '' } : undefined,
          )
        }
        const names = Array.isArray(config.fields) ? config.fields.filter((f): f is string => typeof f === 'string' && !!f) : []
        if (task === 'extract' && names.length) {
          const schema = shape({ fields: shape(Object.fromEntries(names.map((n) => [n, textField]))) })
          return ask(prompts.extract, config, input, signal, schema, (a) => {
            const given = record(a.fields)
            if (!given || !names.every((n) => Object.prototype.hasOwnProperty.call(given, n) && typeof given[n] === 'string')) return undefined
            const fields = Object.fromEntries(names.map((n) => [n, given[n] as string]))
            return { fields, text: names.map((n) => `${n}: ${fields[n]}`).join('\n') }
          })
        }
        if (task !== 'summarise' && task !== 'extract') throw new Error('the step has no task')
        // an extract without named fields is free text, like a summary
        const system = task === 'summarise' ? prompts.summarise : `${prompts.extract}\nShape: {"summary": string}.`
        return ask(system, config, input, signal, shape({ summary: textField }), (a) => {
          const text = filled(a.summary)
          return text === undefined ? undefined : { text }
        })
      },
    },
    writeMessage: {
      rerunSafe: true,
      async run(input, config, signal) {
        return ask(prompts.write, config, input, signal, shape({ subject: textField, body: textField }), (a) => {
          const subject = filled(a.subject)?.trim()
          const body = filled(a.body)
          // a line break in a subject could add headers to a mail
          if (!subject || !body || subject.includes('\n') || subject.includes('\r')) return undefined
          return { subject, body, text: `Subject: ${subject}\n\n${body}` }
        })
      },
    },
  }
}

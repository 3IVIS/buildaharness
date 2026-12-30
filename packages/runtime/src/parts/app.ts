// The app-to-screen interface (README.md, "App interface"). An app declares named actions; a surface (screen or command line)
// starts them and answers what they ask. Everything that goes in or comes out is plain data. Approving is a method of the
// session, which only the surface holds: an action is given `stage`, never `approve`, so nothing it runs can approve.
import { validateAskQuestion, validateAskResponse, type AskQuestion, type AskResponse } from '@buildaharness/harness'
import type { ZodType } from 'zod'
import { MessageInbox } from '../inbox'
import type { ProgressEvent } from '../progress'
import { createApprovals, memoryStore, type Approvals, type Pending } from './approval'
import { createJobRunner, type JobContext, type JobRunner } from './job'
import { createMemorySettingsStore, type SettingsStore } from './settings-store'

export type StopSupport = 'soft' | 'hard' | 'none'

/** Something a person must approve or decline before it happens. */
export interface Decision {
  id: string
  /** What will happen, in one line. */
  summary: string
  details?: string
  /** Present when the person may untick some of them. */
  items?: { id: string; label: string }[]
  warnings?: string[]
  choices: { id: 'approve' | 'decline'; label: string }[]
  /** An answer must give back the fingerprint it saw: a changed plan is refused. */
  fingerprint: string
  reversible: boolean
}

export interface Question { id: string; questions: AskQuestion[] }

export interface DecisionAnswer { choice: 'approve' | 'decline'; fingerprint: string; items?: string[] }

/** What a person should see. Prompts, model answers and timings are not events: they go to the app's own trace. */
export type AppEvent =
  | ProgressEvent
  | { kind: 'text'; chunk: string }
  | { kind: 'note'; text: string; tone?: 'good' | 'warn' | 'bad' }
  | { kind: 'decision'; request: Decision }
  | { kind: 'question'; request: Question }
  | { kind: 'done'; result: unknown }
  | { kind: 'stopped' }
  | { kind: 'failed'; message: string; retryable: boolean; partial: boolean }

export interface AppActionContext extends Pick<JobContext, 'signal' | 'shouldStop' | 'checkpoint' | 'progress' | 'note' | 'text'> {
  /** Puts an effect up for a person. Nothing happens until the surface resolves it. */
  stage(kind: string, payload: unknown, opts?: { origin?: 'user' | 'untrusted' }): Promise<Decision>
  /** Puts questions up for a person; the answer starts a new job (`onAnswer`). */
  ask(questions: AskQuestion[]): Promise<Question>
  /** Messages sent while the job runs (only when the action takes them). */
  inbox: MessageInbox
}

export interface ActionSpec<I = any, R = any> {
  input: ZodType<I>
  /** Checked when given. */
  result?: ZodType<unknown>
  stop: StopSupport
  takesMessages: boolean
  /** The words a person typed in this input, if any: passed to `onUserText`. */
  userText?(input: I): string | undefined
  run(input: I, ctx: AppActionContext): Promise<R>
}

/** Throw from an action to say whether trying again makes sense and whether something already happened. */
export class AppActionError extends Error {
  readonly retryable: boolean
  readonly partial: boolean
  constructor(message: string, opts: { retryable?: boolean; partial?: boolean } = {}) {
    super(message)
    this.name = 'AppActionError'
    this.retryable = opts.retryable ?? false
    this.partial = opts.partial ?? false
  }
}

export type AppOutcome<R> =
  & ({ status: 'done'; result: R; stopRequested: boolean } | { status: 'stopped' } | { status: 'failed'; message: string; retryable: boolean; partial: boolean })
  /** Messages the job never took: the caller runs or returns them. */
  & { unread: string[] }

export interface AppJob<R = unknown> {
  readonly id: string
  readonly action: string
  /** Earlier events are replayed first (of progress, only the latest). */
  subscribe(listener: (e: AppEvent) => void): () => void
  stop(how: 'soft' | 'hard'): void
  /** Never rejects. */
  readonly done: Promise<AppOutcome<R>>
}

export interface ActionDescription {
  name: string
  /** JSON Schema of the input, for the common shapes; `{}` where it cannot be said. */
  input: Record<string, unknown>
  stop: StopSupport
  takesMessages: boolean
}

export type InputOf<S> = S extends ActionSpec<infer I, any> ? I : never
export type ResultOf<S> = S extends ActionSpec<any, infer R> ? R : never
export type ActionSpecs = Record<string, ActionSpec<any, any>>

export interface AppSession<A extends ActionSpecs = ActionSpecs> {
  describe(): { name: string; actions: ActionDescription[] }
  start<K extends keyof A & string>(action: K, input?: unknown): AppJob<ResultOf<A[K]>>
  tell(jobId: string, message: string): 'accepted' | 'not_supported' | 'finished'
  /** A person's answer to a decision. For the surface only: never hand it to a model as a tool. */
  resolve(decisionId: string, answer: DecisionAnswer): AppJob<unknown>
  answer(questionId: string, response: AskResponse): AppJob<unknown>
  pending(): Promise<Array<Decision | Question>>
}

export interface AppDefinition<A extends ActionSpecs> {
  name: string
  actions: A
  approvals?: Approvals
  jobs?: JobRunner
  /** Where unanswered questions are kept. In memory by default. */
  questions?: { store: SettingsStore; key: string }
  onUserText?(text: string): void
  onDeclined?(decision: Decision): Promise<void>
  onAnswer?(question: Question, response: AskResponse, ctx: AppActionContext): Promise<unknown>
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** A copy through JSON that refuses what JSON would silently lose (functions, Maps, Sets, Dates, ...). */
function plain<T>(value: T, what: string): T {
  if (value === undefined) return value
  const text = JSON.stringify(value, function (this: Record<string, unknown>, key: string, converted: unknown) {
    const raw = this[key]
    const tag = Object.prototype.toString.call(raw)
    if (typeof raw === 'function' || typeof raw === 'bigint' || (typeof raw === 'object' && raw !== null && tag !== '[object Object]' && tag !== '[object Array]')) {
      throw new Error(`${what} is not plain data${key ? ` (at "${key}")` : ''}`)
    }
    return converted
  })
  return JSON.parse(text) as T
}

/**
 * The short description of an input schema in `describe()`: types, choices, defaults and what is required, without the other limits.
 * It reads zod 4's definitions; anything it does not know is `{}`.
 */
function jsonSchema(schema: unknown): Record<string, unknown> {
  const def = (schema as { _zod?: { def?: Record<string, any> } } | undefined)?._zod?.def
  switch (def?.type) {
    case 'string': return { type: 'string' }
    case 'number': return { type: 'number' }
    case 'boolean': return { type: 'boolean' }
    case 'literal': return { const: def.values[0] }
    case 'enum': return { type: 'string', enum: Object.values(def.entries) }
    case 'union': return { anyOf: def.options.map(jsonSchema) }
    case 'array': return { type: 'array', items: jsonSchema(def.element) }
    case 'optional': return jsonSchema(def.innerType)
    case 'default': return { ...jsonSchema(def.innerType), default: def.defaultValue }
    // a transform or a pipe: what goes in (a preprocessed value: what it is read as)
    case 'pipe': return jsonSchema(def.in?._zod?.def?.type === 'transform' ? def.out : def.in)
    case 'object': {
      const shape = Object.entries(def.shape as Record<string, any>)
      const required = shape.filter(([, v]) => !v.isOptional()).map(([k]) => k)
      return { type: 'object', properties: Object.fromEntries(shape.map(([k, v]) => [k, jsonSchema(v)])), ...(required.length ? { required } : {}) }
    }
    default: return {}
  }
}

const decisionOf = (p: Pending): Decision => ({
  id: p.id,
  summary: p.shown.summary,
  ...(p.shown.details !== undefined ? { details: p.shown.details } : {}),
  ...(p.shown.items ? { items: p.shown.items } : {}),
  ...(p.shown.warnings ? { warnings: p.shown.warnings } : {}),
  choices: [{ id: 'approve', label: 'Approve' }, { id: 'decline', label: 'Decline' }],
  fingerprint: p.fingerprint,
  reversible: p.shown.reversible,
})

/** The result of a job, for a caller that wants a value or a throw. */
export async function resultOf<R>(job: AppJob<R>): Promise<R> {
  const outcome = await job.done
  if (outcome.status === 'done') return outcome.result
  throw new Error(outcome.status === 'failed' ? outcome.message : 'Stopped.')
}

interface Work<R> {
  action: string
  stop: StopSupport
  takesMessages: boolean
  /** Wait for the work even on a hard stop (an effect being applied). */
  wait?: boolean
  run(ctx: AppActionContext, emit: (e: AppEvent) => void): Promise<R>
}

export function createAppSession<A extends ActionSpecs>(app: AppDefinition<A>): AppSession<A> {
  const approvals = app.approvals ?? createApprovals({ kinds: {}, store: memoryStore() })
  const jobs = app.jobs ?? createJobRunner()
  const questions = app.questions ?? { store: createMemorySettingsStore(), key: 'questions' }
  const running = new Map<string, { takesMessages: boolean; inbox: MessageInbox }>()
  const answering = new Set<string>()
  let questionWrites: Promise<unknown> = Promise.resolve()

  async function readQuestions(): Promise<Question[]> {
    const raw = await questions.store.getSetting(questions.key)
    return Array.isArray(raw) ? (raw as Question[]).filter((q) => typeof q?.id === 'string' && Array.isArray(q.questions)) : []
  }
  function writeQuestions(change: (all: Question[]) => Question[]): Promise<unknown> {
    const next = questionWrites.then(async () => questions.store.setSetting(questions.key, change(await readQuestions())))
    questionWrites = next.catch(() => undefined)
    return next
  }

  function launch<R>(work: Work<R>): AppJob<R> {
    const inbox = new MessageInbox()
    const listeners = new Set<(e: AppEvent) => void>()
    const log: AppEvent[] = []
    let latest: ProgressEvent | undefined
    let ended = false

    const tell = (listener: (e: AppEvent) => void, e: AppEvent): void => {
      try { listener(structuredClone(e)) } catch { /* a listener's failure is its own business */ }
    }
    const emit = (e: AppEvent): void => {
      if (ended) return
      if (e.kind === 'count' || e.kind === 'stage') latest = e
      else log.push(e)
      for (const listener of [...listeners]) tell(listener, e)
    }

    const job = jobs.start(work.action, (jobContext) => {
      const ctx: AppActionContext = {
        signal: jobContext.signal,
        shouldStop: jobContext.shouldStop,
        checkpoint: jobContext.checkpoint,
        progress: jobContext.progress,
        note: jobContext.note,
        text: jobContext.text,
        inbox,
        async stage(kind, payload, opts) {
          const request = decisionOf(await approvals.stage(kind, payload, opts))
          emit({ kind: 'decision', request })
          return request
        },
        async ask(asked) {
          asked.forEach(validateAskQuestion)
          const request: Question = { id: globalThis.crypto.randomUUID(), questions: plain(asked, 'The questions') }
          await writeQuestions((all) => [...all, request])
          emit({ kind: 'question', request })
          return request
        },
      }
      return work.run(ctx, emit)
    }, work.wait ? { onHardStop: 'wait' } : {})

    running.set(job.id, { takesMessages: work.takesMessages, inbox })
    job.subscribe((e) => {
      if (e.kind === 'count' || e.kind === 'stage') {
        const { step: _step, ...progress } = e
        emit(progress as ProgressEvent)
      } else if (e.kind === 'text' || e.kind === 'note') emit(e)
    })

    const done = job.done.then((o): AppOutcome<R> => {
      running.delete(job.id)
      const unread = inbox.poll().map((m) => m.message)
      let outcome: AppOutcome<R>
      if (o.status === 'done') outcome = { status: 'done', result: o.value, stopRequested: o.stopRequested, unread }
      else if (o.status === 'stopped') outcome = { status: 'stopped', unread }
      else {
        const e = o.error
        const known = e instanceof AppActionError ? e : undefined
        outcome = { status: 'failed', message: message(e), retryable: known?.retryable ?? false, partial: known?.partial ?? false, unread }
      }
      emit(outcome.status === 'done' ? { kind: 'done', result: outcome.result }
        : outcome.status === 'stopped' ? { kind: 'stopped' }
          : { kind: 'failed', message: outcome.message, retryable: outcome.retryable, partial: outcome.partial })
      ended = true
      listeners.clear()
      return outcome
    })

    return {
      id: job.id,
      action: work.action,
      done,
      subscribe(listener) {
        if (latest) tell(listener, latest)
        for (const e of log) tell(listener, e)
        if (ended) return () => undefined
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      stop(how) {
        if (work.stop === 'none') return
        job.stop(work.stop === 'soft' ? 'soft' : how)
      },
    }
  }

  const refuse = (why: string, opts?: { retryable?: boolean; partial?: boolean }): never => { throw new AppActionError(why, opts) }

  async function decide(id: string, answer: DecisionAnswer, ctx: AppActionContext, emit: (e: AppEvent) => void): Promise<unknown> {
    const { choice, fingerprint, items } = answer ?? ({} as DecisionAnswer)
    if ((choice !== 'approve' && choice !== 'decline') || typeof fingerprint !== 'string' || (items !== undefined && !Array.isArray(items))) {
      refuse('That is not an answer to a decision: nothing was done.')
    }
    const show = (p: Pending | undefined): void => { if (p?.fingerprint) emit({ kind: 'decision', request: decisionOf(p) }) }
    const unknown = 'There is no such decision, or it was already answered: nothing was done.'
    if (choice === 'decline') {
      const current = await approvals.get(id)
      if (!current) return refuse(unknown)
      if (current.fingerprint !== fingerprint) {
        show(current)
        return refuse('It changed since it was shown: look at it again.', { retryable: true })
      }
      if (!(await approvals.reject(id))) return refuse(unknown)
      await app.onDeclined?.(decisionOf(current))
      return { declined: true }
    }
    const r = await approvals.approve(id, fingerprint, { ...(items ? { items } : {}), signal: ctx.signal })
    if (r.status === 'applied') {
      show(r.next)
      try {
        return plain(r.result, 'The result')
      } catch (e) {
        return refuse(`It was done, but ${message(e)}`, { partial: true })
      }
    }
    if (r.status === 'not_applied') return refuse(r.error, { retryable: true })
    if (r.status === 'outcome_unknown') {
      show(r.current)
      return refuse(r.error, { partial: true })
    }
    if (r.reason === 'unknown') return refuse(unknown)
    show(r.current)
    if (r.reason === 'changed') return refuse('It changed since it was shown: check it and approve again.', { retryable: true })
    if (r.reason === 'in_progress') return refuse('It is already being done.')
    return refuse(r.error ?? 'It can no longer be done: nothing was done.')
  }

  return {
    describe() {
      return {
        name: app.name,
        actions: Object.entries(app.actions).map(([name, a]) => ({ name, input: jsonSchema(a.input), stop: a.stop, takesMessages: a.takesMessages })),
      }
    },
    start<K extends keyof A & string>(action: K, input?: unknown): AppJob<ResultOf<A[K]>> {
      const spec = Object.prototype.hasOwnProperty.call(app.actions, action) ? app.actions[action] : undefined
      // Read now, so a caller that changes its object afterwards changes nothing.
      let given: { value: unknown } | { error: string }
      try { given = { value: plain(input ?? {}, 'The input') } } catch (e) { given = { error: message(e) } }
      return launch<ResultOf<A[K]>>({
        action,
        stop: spec?.stop ?? 'none',
        takesMessages: spec?.takesMessages ?? false,
        async run(ctx) {
          if (!spec) return refuse(`There is no action "${action}".`)
          if ('error' in given) return refuse(given.error)
          const parsed = spec.input.safeParse(given.value)
          if (!parsed.success) return refuse(`The input of "${action}" is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
          const words = spec.userText?.(parsed.data)
          if (words !== undefined) app.onUserText?.(words)
          const result = await spec.run(parsed.data, ctx)
          const checked = spec.result?.safeParse(result)
          if (checked && !checked.success) return refuse(`The result of "${action}" is not what it declares.`, { partial: true })
          try {
            return plain(result, 'The result') as ResultOf<A[K]>
          } catch (e) {
            return refuse(message(e), { partial: true })
          }
        },
      })
    },
    tell(jobId, text) {
      const job = running.get(jobId)
      if (!job) return 'finished'
      if (!job.takesMessages) return 'not_supported'
      app.onUserText?.(text)
      job.inbox.enqueue(text)
      return 'accepted'
    },
    resolve(decisionId, answer) {
      const given = structuredClone(answer)
      return launch({ action: 'resolve', stop: 'hard', takesMessages: false, wait: true, run: (ctx, emit) => decide(decisionId, given, ctx, emit) })
    },
    answer(questionId, response) {
      const given = structuredClone(response)
      return launch({
        action: 'answer', stop: 'hard', takesMessages: false, wait: true,
        async run(ctx) {
          const gone = 'There is no such question, or it was already answered.'
          if (answering.has(questionId)) return refuse(gone)
          answering.add(questionId)
          try {
            const question = (await readQuestions()).find((q) => q.id === questionId)
            if (!question) return refuse(gone)
            if (!app.onAnswer) return refuse('This app takes no answers.')
            try { validateAskResponse(question.questions, given) } catch (e) { return refuse(message(e), { retryable: true }) }
            await writeQuestions((all) => all.filter((q) => q.id !== questionId))
            return plain(await app.onAnswer(question, given, ctx), 'The result')
          } finally {
            answering.delete(questionId)
          }
        },
      })
    },
    async pending() {
      const decisions = (await approvals.list()).filter((p) => !p.claimed && p.fingerprint).map(decisionOf)
      return [...decisions, ...(await readQuestions())]
    },
  }
}

import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from './llm-client'

// Stopping work that is already running. Browser-safe. A flow run stopped through its own signal throws AbortedError (errors.ts);
// TurnAbortedError is for the work inside a step.

/** Thrown inside a turn or job once its AbortSignal has fired. */
export class TurnAbortedError extends Error {
  constructor() {
    super('Turn stopped')
    this.name = 'TurnAbortedError'
  }
}

/** Holds the signal of the turn currently running (one turn at a time per owner of the gate). */
export interface AbortGate {
  signal?: AbortSignal
  /** Set by `refuseAfterStop` when it gave up waiting for a call that was running at the stop. The owner clears it before a job. */
  cut?: boolean
}

function check(gate: AbortGate): void {
  if (gate.signal?.aborted) throw new TurnAbortedError()
}

/**
 * Wraps an LLM client so every call is refused before it starts, and its result discarded after it
 * returns, once the current turn's signal has aborted. Nothing after the last completed call can
 * reach the transcript, because a turn only appends to it after its model calls finish. With no
 * signal set the wrapper is a pass-through.
 */
export function gateLlmClient(client: ILLMClient, gate: AbortGate): ILLMClient {
  // Each method hands straight through while no signal is armed (the CLI, scripts, resumed approvals), so a turn that cannot be stopped sees no extra async hops.
  // While one is armed the call carries it, so a backend that honours it cuts the request off instead of running (and being billed) to its end.
  const carrying = (options?: ChatOptions): ChatOptions => ({ ...options, signal: options?.signal ?? gate.signal })
  const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
    check(gate)
    let out: T
    try {
      out = await work()
    } catch (error) {
      check(gate)
      throw error
    }
    check(gate)
    return out
  }
  return {
    callChat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
      if (!gate.signal) return client.callChat(messages, options)
      return (async function* () {
        check(gate)
        try {
          for await (const token of client.callChat(messages, carrying(options))) {
            check(gate)
            yield token
          }
        } catch (error) {
          check(gate)
          throw error
        }
      })()
    },
    callChatSync(messages: ChatMessage[], options?: ChatOptions): Promise<string> {
      if (!gate.signal) return client.callChatSync(messages, options)
      return guarded(() => client.callChatSync(messages, carrying(options)))
    },
    callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
      if (!gate.signal) return client.callChatStructured(messages, tools, options)
      return guarded(() => client.callChatStructured(messages, tools, carrying(options)))
    },
  }
}

/** Rejects with TurnAbortedError as soon as `signal` aborts, without waiting for `work`; `work`'s own late outcome is swallowed. */
export function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => undefined)
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new TurnAbortedError())
    const onAbort = (): void => reject(new TurnAbortedError())
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v) },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
}

/**
 * A client for one job that can be stopped: every call carries `signal` (so a backend that honours it cuts the request off), the wait ends the
 * moment it aborts even on a backend that ignores it, and what such a call returns later is dropped. With no signal the client is returned as is.
 */
export function stoppableLlmClient(client: ILLMClient, signal?: AbortSignal): ILLMClient {
  if (!signal) return client
  const withSignal = (options?: ChatOptions): ChatOptions => ({ ...options, signal })
  return {
    callChat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
      return (async function* () {
        if (signal.aborted) throw new TurnAbortedError()
        for await (const token of client.callChat(messages, withSignal(options))) {
          if (signal.aborted) throw new TurnAbortedError()
          yield token
        }
      })()
    },
    // Checked before the call is started: once stopped, no further call is made.
    callChatSync: (messages, options) => (signal.aborted ? Promise.reject(new TurnAbortedError()) : raceAbort(client.callChatSync(messages, withSignal(options)), signal)),
    callChatStructured: (messages, tools, options) => (signal.aborted ? Promise.reject(new TurnAbortedError()) : raceAbort(client.callChatStructured(messages, tools, withSignal(options)), signal)),
  }
}

/**
 * Refuses to start a call once the gate's signal has aborted; a call already running is left to finish and keeps its result. For a job
 * that ends at its next step boundary, whose inner steps must not go on calling the model meanwhile. With no signal it is a pass-through.
 * With `cutAfterMs`, a call still running that long after the stop is given up (the request is aborted and `gate.cut` is set), so a stop
 * does not wait out a model that no longer answers.
 */
export function refuseAfterStop(client: ILLMClient, gate: AbortGate, options_: { cutAfterMs?: number } = {}): ILLMClient {
  const running = <T>(call: (options: ChatOptions | undefined) => Promise<T>, options: ChatOptions | undefined): Promise<T> => {
    const signal = gate.signal
    if (signal?.aborted) return Promise.reject(new TurnAbortedError())
    const wait = options_.cutAfterMs
    if (!signal || wait === undefined) return call(options)
    const own = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let onStop: (() => void) | undefined
    const gaveUp = new Promise<never>((_, reject) => {
      onStop = () => { timer = setTimeout(() => { gate.cut = true; own.abort(); reject(new TurnAbortedError()) }, wait) }
      signal.addEventListener('abort', onStop, { once: true })
    })
    options?.signal?.addEventListener('abort', () => own.abort(), { once: true })
    const work = call({ ...options, signal: own.signal })
    work.catch(() => undefined)
    return Promise.race([work, gaveUp]).finally(() => { if (timer) clearTimeout(timer); if (onStop) signal.removeEventListener('abort', onStop) })
  }
  return {
    callChat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string> {
      if (!gate.signal?.aborted) return client.callChat(messages, options)
      return (async function* (): AsyncIterable<string> {
        throw new TurnAbortedError()
      })()
    },
    callChatSync: (messages, options) => running((o) => client.callChatSync(messages, o), options),
    callChatStructured: (messages, tools, options) => running((o) => client.callChatStructured(messages, tools, o), options),
  }
}

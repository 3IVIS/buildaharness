import type { ILLMClient } from '../llm-client'

/**
 * Sample mode: the app runs on invented, seeded data with no network and no model. Reading works; anything that would call
 * a model says it is a sample instead. The data and the text are the app's; this holds the switch and the refusing client.
 */

export interface SampleMode {
  /** The backend name a failed step reads to say "this is a sample" rather than "check your key". */
  backend: string
  /** What the screen says wherever a model would have answered. */
  message: string
  /** Whether a backend name (from config or from an error) is the sample's. */
  isSample(backend: string | undefined): boolean
  /** A model client that never reaches a model: every call throws the message. */
  llm(): ILLMClient
  /** A chat message answered at once with the message, nothing recorded. */
  answer(): { reply: string; model: string }
}

/**
 * A model client for where there is no model (sample mode, no key yet): every call fails with `message`, which a chat shows as it is.
 * `callChat` is a generator like a real client's, so a caller that streams gets the message too and not a type error.
 */
export function createRefusingClient(message: string): ILLMClient {
  const refuse = (): never => {
    throw new Error(message)
  }
  return {
    async *callChat() {
      refuse()
    },
    callChatSync: async () => refuse(),
    callChatStructured: async () => refuse(),
  }
}

export function createSampleMode(options: { backend: string; message: string }): SampleMode {
  const { backend, message } = options
  return {
    backend,
    message,
    isSample: (name) => name === backend,
    llm: () => createRefusingClient(message),
    answer: () => ({ reply: `${message}.`, model: backend }),
  }
}

export type DataSource = 'sample' | 'live' | 'unavailable'

/** The sample is used when asked for, or when there is nothing live to use and the app allows a fallback. */
export function chooseDataSource(options: { sample?: boolean; liveAvailable: boolean; fallbackToSample?: boolean }): DataSource {
  if (options.sample) return 'sample'
  if (options.liveAvailable) return 'live'
  return options.fallbackToSample ? 'sample' : 'unavailable'
}

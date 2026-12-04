// Small mechanics around the model calls and page reads a service makes for a screen: a client that remembers the message of the last error it raised
// (so a failed turn can be told to the person with that message), a wait for work that ends early when a stop is signalled, reading the pages a message
// pointed to (each failure kept with its reason), and a saved text setting with a fallback. Browser-safe: no node:* and no DOM imports.
import type { ILLMClient } from '../llm-client'
import type { SettingsStore } from './settings-store'

/** The model client, remembering the message of the last error it raised. The error still reaches the caller. */
export function rememberErrors(inner: ILLMClient, remember: (message: string) => void): ILLMClient {
  const note = (e: unknown): never => {
    remember(e instanceof Error ? e.message : String(e))
    throw e
  }
  return {
    ...(inner.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
    async *callChat(messages, options) {
      try {
        yield* inner.callChat(messages, options)
      } catch (e) {
        note(e)
      }
    },
    callChatSync: (messages, options) => inner.callChatSync(messages, options).catch(note),
    callChatStructured: (messages, tools, options) => inner.callChatStructured(messages, tools, options).catch(note),
  }
}

/**
 * The work's result, or `'stopped'` as soon as the signal aborts (at once when it already has). The work itself is not cancelled: it finishes in
 * the background. Without a signal this is just the work.
 */
export async function raceStop<T>(work: Promise<T>, signal?: AbortSignal): Promise<T | 'stopped'> {
  if (!signal) return work
  return Promise.race([
    work,
    new Promise<'stopped'>((resolve) => {
      if (signal.aborted) resolve('stopped')
      else signal.addEventListener('abort', () => resolve('stopped'), { once: true })
    }),
  ])
}

export interface ReferencePages {
  pages: { url: string; text: string }[]
  failed: { url: string; reason: string }[]
}

/** Reads the pages a message pointed to, each cut to `maxChars`; a page that cannot be read is listed with why (wording passed in). */
export async function readReferencePages(urls: readonly string[], options: { fetchPage?: (url: string) => Promise<string>; maxChars: number; noReader: string; noText: string }): Promise<ReferencePages> {
  const out: ReferencePages = { pages: [], failed: [] }
  for (const url of urls) {
    if (!options.fetchPage) {
      out.failed.push({ url, reason: options.noReader })
      continue
    }
    try {
      const text = (await options.fetchPage(url)).trim()
      if (text) out.pages.push({ url, text: text.slice(0, options.maxChars) })
      else out.failed.push({ url, reason: options.noText })
    } catch (e) {
      out.failed.push({ url, reason: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

/** A saved text setting, or the fallback when it is missing or only white space. */
export async function savedText(store: SettingsStore, key: string, fallback: string): Promise<string> {
  const v = await store.getSetting(key)
  return typeof v === 'string' && v.trim() ? v : fallback
}

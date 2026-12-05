/**
 * The bodies of the tools of a stdio tool server, over ports: read a file, list a directory, stage a write / shell command / email
 * for approval, fetch a page, search the web, recall memory, create and list reminders. The tool table (names, descriptions, input
 * schemas) and everything platform (the file system, sockets, the DNS-pinned fetch, the lexical patterns) stay in the server; this
 * part owns the order of the steps, the wording of the results and what is reported to the parent.
 *
 * Safety is kept as it was: every staging tool only stages (never applies), the path is validated before anything is staged, the
 * read-only tools return a `GatedOutcome` for the server to run behind the gate (the server's table names the gate at each
 * registration, so it stays visible and pinned there), a fetched page is handed to the parent raw and to the model tagged as untrusted, and the
 * reminder-vs-fact guard refuses a fact-shaped "reminder" (a refusal is not reported: declining is the tool working).
 */
import { errorMessage, toolError, toolText, type GatedOutcome, type ToolServerResult } from './tool-server-skeleton'
import type { ReminderFileRecord } from './tool-server-reminders'

export interface ToolHandlerPorts {
  /** Tells the parent what a call returned (a fetch reports the raw page before the model gets it tagged). */
  reportToolResult(tool: string, input: unknown, text: string, ok?: boolean, notFound?: boolean): Promise<void>
  /** Resolves a requested path against the workspace and verifies it (real path included); throws outside it. */
  resolvePath(requested: string): Promise<string>
  /** Undefined when the file does not exist. */
  readTextFile(path: string): Promise<string | undefined>
  /** The names in a directory; empty when it does not exist. */
  listNames(path: string): Promise<string[]>
  /** Writes the pending-action record and returns its id. */
  stage(payload: { kind: string } & Record<string, unknown>): Promise<{ id: string }>
  /** Eval harness only: a symptom text makes the call fail; undefined in the product. */
  takeInjectedFailure?(): string | undefined
  /** The parent runs the tool and hands back finished text; undefined when it declined or is unreachable. */
  delegate(tool: string, input: unknown): Promise<string | undefined>
  /** The page behind a URL as capped text (the SSRF guard and the pinned connection are the host's). */
  fetchText(url: string): Promise<string>
  /** Wraps fetched text as untrusted content (with an injection warning when flagged). */
  tagUntrusted(text: string): string
  /** A web search, returned already wrapped as untrusted content. */
  search(query: string): Promise<string>
  isEmailAddress(value: string): boolean
  reminders?: {
    file: string
    create(file: string, text: string): Promise<ReminderFileRecord>
    read(file: string): Promise<ReminderFileRecord[]>
    /** The reminder-vs-fact guard: true when the text reads as a fact about the user. Lexical, so the host owns it. */
    textIsFact(text: string): boolean
    /** True when the turn's raw user message is a fact with no reminder request of its own. */
    messageIsFactOnly(): boolean
  }
}

export type ToolHandlers = ReturnType<typeof createToolHandlers>

export function createToolHandlers(ports: ToolHandlerPorts) {
  return {
    readFile: async (path: string): Promise<GatedOutcome> => {
      const injected = ports.takeInjectedFailure?.()
      if (injected !== undefined) return { text: `Error: ${injected}`, isError: true, report: { ok: false } }
      const content = await ports.readTextFile(await ports.resolvePath(path))
      if (content === undefined) return { text: `File not found: ${path}`, isError: true, report: { ok: false, notFound: true } }
      return { text: content, report: {} }
    },

    listDirectory: async (path: string): Promise<GatedOutcome> => {
      const injected = ports.takeInjectedFailure?.()
      if (injected !== undefined) return { text: `Error: ${injected}`, isError: true, report: { ok: false } }
      return { text: (await ports.listNames(await ports.resolvePath(path))).join('\n'), report: {} }
    },

    /** Stages only: an out-of-workspace path fails before anything is staged. */
    stageWrite: async (path: string, content: string): Promise<ToolServerResult> => {
      try {
        await ports.resolvePath(path)
        const { id } = await ports.stage({ kind: 'write', path, content })
        return toolText(`Staged a write to "${path}" (id: ${id}). Nothing has been written yet — it needs the user's approval.`)
      } catch (err) {
        return toolError(`Error: ${errorMessage(err)}`)
      }
    },

    /** Stages only, every call: there is no safe subset of commands that skips approval. */
    stageShell: async (command: string, cwd: string | undefined): Promise<ToolServerResult> => {
      try {
        const resolvedCwd = await ports.resolvePath(cwd ?? '.')
        const { id } = await ports.stage({ kind: 'shell', command, cwd: resolvedCwd })
        return toolText(`Staged running \`${command}\` in "${resolvedCwd}" (id: ${id}). Nothing has run yet — it needs the user's approval.`)
      } catch (err) {
        return toolError(`Error: ${errorMessage(err)}`)
      }
    },

    /** Stages only: a malformed address is refused before anything is staged. */
    stageEmail: async (m: { to: string; subject: string; body: string; cc?: string; bcc?: string }): Promise<ToolServerResult> => {
      try {
        for (const [label, value] of [['to', m.to], ['cc', m.cc], ['bcc', m.bcc]] as const) {
          if (value !== undefined && value !== '' && !ports.isEmailAddress(value)) throw new Error(`"${label}" is not a valid email address: ${value}`)
        }
        const payload: { kind: string } & Record<string, unknown> = { kind: 'email', to: m.to, subject: m.subject, body: m.body }
        if (m.cc) payload.cc = m.cc
        if (m.bcc) payload.bcc = m.bcc
        const { id } = await ports.stage(payload)
        return toolText(`Staged an email to ${m.to} — subject "${m.subject}" (id: ${id}). Nothing has been sent yet — it needs the user's approval.`)
      } catch (err) {
        return toolError(`Error: ${errorMessage(err)}`)
      }
    },

    fetchUrl: async (url: string): Promise<GatedOutcome> => {
      const delegated = await ports.delegate('fetch_url', { url })
      if (delegated !== undefined) return { text: delegated }
      const text = await ports.fetchText(url)
      // The parent is told the raw page text; the model gets it tagged.
      await ports.reportToolResult('fetch_url', { url }, text)
      return { text: ports.tagUntrusted(text) }
    },

    webSearch: async (query: string): Promise<GatedOutcome> => {
      const delegated = await ports.delegate('web_search', { query })
      if (delegated !== undefined) return { text: delegated }
      return { text: await ports.search(query), report: {} }
    },

    /** Served by the parent (its memory adapter holds the digests); reports unavailable rather than guessing. */
    recallMemory: async (id: string | undefined): Promise<GatedOutcome> => {
      const text = await ports.delegate('recall_memory', id ? { id } : {})
      if (text === undefined) return { text: 'Error: recall_memory is unavailable right now.', isError: true }
      return { text, isError: text.startsWith('Error:'), report: {} }
    },

    /** A refusal (a fact-shaped text) carries no `report`: declining is the tool working. */
    createReminder: async (text: string): Promise<GatedOutcome> => {
      const r = ports.reminders
      if (!r) throw new Error('reminders are not configured')
      if (r.textIsFact(text) || r.messageIsFactOnly()) {
        return { text: 'Not created as a reminder — this reads as a fact about the user, not a to-do, and is already captured separately. Just acknowledge it in your reply; no reminder is needed.' }
      }
      const record = await r.create(r.file, text)
      return { text: `Reminder created: "${record.rawText}" (id ${record.id}).` }
    },

    listReminders: async (): Promise<GatedOutcome> => {
      const r = ports.reminders
      if (!r) throw new Error('reminders are not configured')
      const reminders = await r.read(r.file)
      return { text: reminders.length === 0 ? 'No reminders yet.' : reminders.map((x) => `- ${x.rawText}${x.done ? ' (done)' : ''}`).join('\n') }
    },
  }
}

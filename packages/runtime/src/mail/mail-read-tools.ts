import type { Account, Folder, Message, TodoItem } from './model'
import { buildMailModelInput, type MailField } from './mail-input'
import { folderExcluded } from './privacy'
import { MAIL_UNTRUSTED_PROMPT } from './mail-flags'
import { wrapUntrusted } from '../parts/untrusted'

/**
 * Read-only mail tools (A2, plan section 6): search, read thread, list folders, summarise, list to-do. Each runs through the
 * read-only gate (`evaluateToolPolicy`) before it executes, and each reads mail only through the F8 choke point
 * (`buildMailModelInput`): mail the model may not read (account off, excluded folder or sender) contributes no text, no subject
 * and no sender to any result, only a count. Results carry `readMail` so the caller marks the rest of the turn
 * `untrusted_mail` (the origin that makes any later non-read-only tool wait for approval). Summarising needs a model, injected
 * as a plain text function: this module imports no LLM client. No `node:*` and no DOM imports.
 *
 * The generic half of Email's Chat tool surface: the gate order, what each tool reads and how it words its result.
 * What is the app's comes in through `MailReadPorts`: the read-only gate (the app's tool policy and its control state), the mail search (local
 * cache and the server), the context chips and which accounts are read from a local mail program.
 */

export type SearchScope = 'local' | 'server' | 'both' | 'auto'
export const SEARCH_SCOPES: readonly SearchScope[] = ['local', 'server', 'both', 'auto']

/** What a search is asked for (the shape the host's search takes). */
export interface ReadSearchQuery { text?: string; from?: string; folderId?: string; unreadOnly?: boolean; after?: string; before?: string }

/** What a search returns, as far as the tools read it. */
export interface ReadSearchOutcome {
  hits: Array<{ message: Message; outsideWindow: boolean }>
  scopeUsed: 'local' | 'server' | 'both'
  withheld: number
  serverError?: { code: string; message: string }
  serverUnavailable?: boolean
  localOnly?: boolean
}

/** A context chip, as far as the tools read it (the host's chips fit). */
export interface ReadContextChip { kind: string; messageId?: string; threadId?: string }
export interface ReadContext { chips: ReadContextChip[] }

/** The part of a mail cache the tools read (an `EmailCache` fits). */
export interface ReadToolCache {
  getFolders(accountId: string): Promise<Folder[]>
  getMessage(id: string): Promise<Message | undefined>
  queryMessages(query: { threadId?: string; folderId?: string; read?: boolean; since?: string; before?: string }, window: { offset: number; limit: number }): Promise<{ items: Message[]; total: number }>
}

/** The read-only gate's answer; the host's tool-policy result fits and is passed on whole. */
export interface ReadToolGate { decision: string; reason: string }

export interface MailReadPorts<G extends ReadToolGate = ReadToolGate> {
  /** The gate for a tool call, decided before anything runs. */
  gate(name: string): G
  /** True when the host's tool classes list the tool as read-only. */
  isReadOnly(name: string): boolean
  /** Search the mailbox; the host fills in the cache, the provider and the review window. `accept` runs on each candidate before its text can decide a match. */
  search(query: ReadSearchQuery, scope: SearchScope, options: { limit: number; accept: (m: Message) => boolean }): Promise<ReadSearchOutcome>
  /** The messages the context chips point at, at most `limit`. */
  resolveContext(context: ReadContext, limit: number): Promise<{ messages: Message[] }>
  /** The account is read from a local mail program (no server to ask). */
  isLocalOnly(account: Account): boolean
}

export const MAIL_READ_TOOL_NAMES = ['mail_search', 'mail_read_thread', 'mail_list_folders', 'mail_summarise', 'mail_list_todo', 'mail_count', 'mail_catch_up'] as const
export type MailReadToolName = (typeof MAIL_READ_TOOL_NAMES)[number]

export const MAIL_SUMMARISE_SYSTEM_PROMPT = 'You summarise email for their owner in one short paragraph: who wrote, what is asked or decided, and any date. ' + MAIL_UNTRUSTED_PROMPT

/** Text in, text out; the caller wires it to a model. */
export type MailSummariser = (system: string, user: string) => Promise<string>

export interface MailReadToolDeps {
  account: Account
  cache: ReadToolCache
  context: ReadContext
  /** Needed only by `mail_summarise`. */
  summarise?: MailSummariser
  /** Needed only by `mail_list_todo`. */
  listTodo?: () => Promise<TodoItem[]>
  /** Needed only by `mail_catch_up`: runs the review for a window (`undefined` = the account's own) and returns plain lines plus the threads that need a response. */
  catchUp?: (window: string | undefined) => Promise<{ /** Computed counts, safe as plain text. */ summary: string[]; /** Thread subjects and reasons, written from mail: shown wrapped as data. */ details: string[]; needsResponse: Array<{ threadId: string; subject: string }> }>
  /** Characters of one body shown (default 2000). */
  maxBodyChars?: number
  /** Results per search (default 20, at most 50). */
  searchLimit?: number
  /** Start of the review window (ISO); results older than it are marked as outside the reviewed window. */
  windowSince?: string
}

type RunDeps = MailReadToolDeps & { ports: MailReadPorts }

export interface MailToolCitation { messageId: string; threadId: string; subject: string }

export interface MailToolResult<G extends ReadToolGate = ReadToolGate> {
  ok: boolean
  /** Text for the model (or the error). Mail text inside is wrapped as untrusted. */
  text: string
  /** The messages whose text the result drew on, so the reply can cite them. */
  citations: MailToolCitation[]
  /** True when mail text reached the result: the caller marks the turn `untrusted_mail`. */
  readMail: boolean
  /** How many messages were left out because the user excluded them or the account is off. */
  withheld: number
  gate: G
}

export function isMailReadTool(name: string): name is MailReadToolName {
  return (MAIL_READ_TOOL_NAMES as readonly string[]).includes(name)
}

const fail = <G extends ReadToolGate>(gate: G, text: string): MailToolResult<G> => ({ ok: false, text, citations: [], readMail: false, withheld: 0, gate })
const truncate = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}… [cut]` : s)

export async function runMailReadTool<G extends ReadToolGate>(name: string, args: Record<string, unknown>, deps: MailReadToolDeps, ports: MailReadPorts<G>): Promise<MailToolResult<G>> {
  const gate = ports.gate(name)
  const run: RunDeps = { ...deps, ports: ports as MailReadPorts }
  return (await runGated(name, args, run, gate)) as MailToolResult<G>
}

async function runGated(name: string, args: Record<string, unknown>, deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  if (!deps.ports.isReadOnly(name) || !isMailReadTool(name)) return fail(gate, `${name} is not a read-only mail tool`)
  if (gate.decision !== 'ALLOW') return fail(gate, `${name} was not run: ${gate.reason}`)
  const folders = await deps.cache.getFolders(deps.account.id)
  switch (name) {
    case 'mail_list_folders': return listFolders(folders, deps, gate)
    case 'mail_search': return search(args, folders, deps, gate)
    case 'mail_read_thread': return readThread(args, folders, deps, gate)
    case 'mail_summarise': return summarise(args, folders, deps, gate)
    case 'mail_list_todo': return listTodo(args, deps, gate)
    case 'mail_count': return count(args, folders, deps, gate)
    case 'mail_catch_up': return catchUpTool(args, deps, gate)
  }
}

function listFolders(folders: Folder[], deps: RunDeps, gate: ReadToolGate): MailToolResult {
  // An excluded folder is not named, not given an id and not counted: only how many were left out is said, so the model input carries none of the
  // excluded names.
  const shown = folders.filter((f) => !folderExcluded(deps.account.excludedFolders, f))
  const lines = shown.map((f) => `${f.name} [id ${f.id}] kind=${f.kind} unread=${f.unreadCount}`)
  const left = folders.length - shown.length
  if (left > 0) lines.push(`(${left} folder${left === 1 ? '' : 's'} excluded from Aielia, not listed)`)
  return { ok: true, text: lines.join('\n') || '(no folders)', citations: [], readMail: false, withheld: 0, gate }
}

function renderMessage(m: Message, folders: Folder[], deps: RunDeps, fields: MailField[], bodyChars: number): { text: string } | undefined {
  const input = buildMailModelInput(deps.account, { ...m, textBody: truncate(m.textBody, bodyChars) }, folders, fields)
  return input.ok ? { text: `[message ${m.id} thread ${m.threadId}]\n${input.text}` } : undefined
}

async function search(args: Record<string, unknown>, folders: Folder[], deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  const str = (k: string): string | undefined => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined)
  const folderArg = str('folder')
  const folder = folderArg ? folders.find((f) => !folderExcluded(deps.account.excludedFolders, f) && (f.id === folderArg || f.name.toLowerCase() === folderArg.toLowerCase())) : undefined
  if (folderArg && !folder) return fail(gate, `No folder named "${folderArg}".`)
  const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || deps.searchLimit || 20)))
  const scopeArg = str('scope')
  if (scopeArg && !(SEARCH_SCOPES as readonly string[]).includes(scopeArg)) return fail(gate, `Unknown scope "${scopeArg}". Use local, server, both or auto.`)
  const scope = (scopeArg ?? 'auto') as SearchScope
  const res = await deps.ports.search(
    { text: str('text'), from: str('from'), folderId: folder?.id, unreadOnly: args.unreadOnly === true ? true : undefined, after: str('after'), before: str('before') },
    scope,
    // Judge readability BEFORE matching text: an excluded message contributes nothing but a count.
    { limit, accept: (m) => buildMailModelInput(deps.account, m, folders, ['headers']).ok },
  )
  const out: string[] = []
  const citations: MailToolCitation[] = []
  for (const h of res.hits) {
    const shown = renderMessage(h.message, folders, deps, ['headers'], 0)
    if (!shown) continue
    const snippet = truncate(h.message.textBody.replace(/\s+/g, ' ').trim(), 160)
    out.push(`${shown.text}${h.outsideWindow ? '\n(older than your review window)' : ''}\nSnippet:\n${wrapUntrusted(snippet)}`)
    citations.push({ messageId: h.message.id, threadId: h.message.threadId, subject: h.message.subject })
  }
  const notes: string[] = []
  if (res.withheld) notes.push(`${res.withheld} message${res.withheld === 1 ? '' : 's'} not shown: excluded from Aielia or account read is off.`)
  if (res.scopeUsed !== 'local') notes.push('The mail server was searched too.')
  if (res.serverError) notes.push(`The mail server could not be searched (${res.serverError.code}); these are the results already on this device, so older mail may be missing.`)
  if (res.serverUnavailable) notes.push(res.localOnly ? 'This account is read from your mail program, which holds only the mail it downloaded, so older mail on the server was not searched.' : 'The mail server is not reachable from here, so only mail on this device was searched.')
  const text = (out.join('\n\n') || 'No matching messages.') + (notes.length ? `\n(${notes.join(' ')})` : '')
  return { ok: true, text, citations, readMail: out.length > 0, withheld: res.withheld, gate }
}

/** Thread id from the args, else from the "this one" chip. */
function threadIdFor(args: Record<string, unknown>, deps: RunDeps): string | undefined {
  if (typeof args.threadId === 'string' && args.threadId) return args.threadId
  for (const c of deps.context.chips) if (c.kind === 'thread') return c.threadId
  for (const c of deps.context.chips) if (c.kind === 'message' && c.threadId) return c.threadId
  return undefined
}

async function threadMessages(threadId: string, deps: RunDeps): Promise<Message[]> {
  const r = await deps.cache.queryMessages({ threadId }, { offset: 0, limit: 200 })
  return r.items.filter((m) => m.accountId === deps.account.id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))
}

async function readThread(args: Record<string, unknown>, folders: Folder[], deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  let threadId = threadIdFor(args, deps)
  if (!threadId) {
    const chipMsg = deps.context.chips.find((c) => c.kind === 'message')
    if (chipMsg?.kind === 'message' && chipMsg.messageId) threadId = (await deps.cache.getMessage(chipMsg.messageId))?.threadId
  }
  if (!threadId) return fail(gate, 'No thread given and no open message or thread in the context.')
  const msgs = await threadMessages(threadId, deps)
  if (msgs.length === 0) return fail(gate, `No thread ${threadId}.`)
  const rendered: string[] = []
  const citations: MailToolCitation[] = []
  let withheld = 0
  for (const m of msgs) {
    const r = renderMessage(m, folders, deps, ['headers', 'body'], deps.maxBodyChars ?? 2000)
    if (!r) { withheld++; continue }
    rendered.push(r.text)
    citations.push({ messageId: m.id, threadId: m.threadId, subject: m.subject })
  }
  if (rendered.length === 0) return { ok: false, text: `Thread ${threadId} is excluded from Aielia (or the account read switch is off); its text was not read.`, citations: [], readMail: false, withheld, gate }
  const text = rendered.join('\n\n') + (withheld ? `\n(${withheld} message${withheld === 1 ? '' : 's'} not shown: excluded.)` : '')
  return { ok: true, text, citations, readMail: true, withheld, gate }
}

async function summarise(args: Record<string, unknown>, folders: Folder[], deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  if (!deps.summarise) return fail(gate, 'Summarising is not available (no model wired).')
  let msgs: Message[]
  if (typeof args.threadId === 'string' && args.threadId) msgs = await threadMessages(args.threadId, deps)
  else if (typeof args.topic === 'string' && args.topic.trim()) {
    // Find the threads about the topic (local, and the server when the local answer is thin), then summarise up to three.
    const found = await deps.ports.search({ text: args.topic.trim() }, 'auto', { limit: 12, accept: (m) => buildMailModelInput(deps.account, m, folders, ['headers']).ok })
    const threadIds = [...new Set(found.hits.map((h) => h.message.threadId))].slice(0, 3)
    msgs = []
    for (const t of threadIds) msgs.push(...(await threadMessages(t, deps)))
    if (msgs.length === 0) return fail(gate, `No mail found about "${args.topic.trim()}".`)
  } else msgs = (await deps.ports.resolveContext(deps.context, 30)).messages.filter((m) => m.accountId === deps.account.id)
  if (msgs.length === 0) return fail(gate, 'Nothing to summarise: no thread given and the context chips point at no messages.')
  const parts: string[] = []
  const citations: MailToolCitation[] = []
  let withheld = 0
  for (const m of msgs.slice(0, 30)) {
    const r = renderMessage(m, folders, deps, ['headers', 'body'], deps.maxBodyChars ?? 2000)
    if (!r) { withheld++; continue }
    parts.push(r.text)
    citations.push({ messageId: m.id, threadId: m.threadId, subject: m.subject })
  }
  // Nothing readable: the model is never called.
  if (parts.length === 0) return { ok: false, text: 'Every message here is excluded from Aielia (or the account read switch is off); nothing was read.', citations: [], readMail: false, withheld, gate }
  let answer: string
  try {
    answer = await deps.summarise(MAIL_SUMMARISE_SYSTEM_PROMPT, parts.join('\n\n'))
  } catch (e) {
    return { ok: false, text: `Summary failed: ${e instanceof Error ? e.message : String(e)}`, citations, readMail: true, withheld, gate }
  }
  return { ok: true, text: answer + (withheld ? `\n(${withheld} excluded message${withheld === 1 ? '' : 's'} left out.)` : ''), citations, readMail: true, withheld, gate }
}

async function listTodo(args: Record<string, unknown>, deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  if (!deps.listTodo) return fail(gate, 'The to-do list is not available.')
  const status = typeof args.status === 'string' ? args.status : 'open'
  const items = (await deps.listTodo()).filter((t) => t.status === status)
  // To-do titles and reasons were written from mail by a model; they are shown wrapped as data, and an item whose
  // thread is excluded is withheld like any other mail-derived text.
  let withheld = 0
  const lines: string[] = []
  const citations: MailToolCitation[] = []
  for (const t of items) {
    if (t.threadId) {
      const msgs = await threadMessages(t.threadId, deps)
      const folders = await deps.cache.getFolders(deps.account.id)
      if (msgs.length > 0 && !msgs.some((m) => buildMailModelInput(deps.account, m, folders, ['headers']).ok)) { withheld++; continue }
      if (msgs[0]) citations.push({ messageId: msgs[msgs.length - 1].id, threadId: t.threadId, subject: msgs[0].subject })
    }
    lines.push(`- [${t.group}] ${t.title}${t.dueDate ? ` (due ${t.dueDate})` : ''} — ${t.reason}${t.threadId ? ` [thread ${t.threadId}]` : ''}`)
  }
  const text = (lines.join('\n') || `No ${status} to-do items.`) + (withheld ? `\n(${withheld} item${withheld === 1 ? '' : 's'} not shown: excluded.)` : '')
  return { ok: true, text, citations, readMail: false, withheld, gate }
}

type GroupBy = 'none' | 'sender' | 'domain' | 'folder' | 'month'
const GROUPS: readonly GroupBy[] = ['none', 'sender', 'domain', 'folder', 'month']

async function count(args: Record<string, unknown>, folders: Folder[], deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  const str = (k: string): string | undefined => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined)
  const groupBy = (str('groupBy') ?? 'none') as GroupBy
  if (!GROUPS.includes(groupBy)) return fail(gate, `Unknown groupBy "${groupBy}". Use none, sender, domain, folder or month.`)
  const folderArg = str('folder')
  const folder = folderArg ? folders.find((f) => !folderExcluded(deps.account.excludedFolders, f) && (f.id === folderArg || f.name.toLowerCase() === folderArg.toLowerCase())) : undefined
  if (folderArg && !folder) return fail(gate, `No folder named "${folderArg}".`)
  const needle = str('text')?.toLowerCase()
  const from = str('from')?.toLowerCase()
  const top = Math.min(50, Math.max(1, Math.floor(Number(args.top) || 10)))
  const groups = new Map<string, number>()
  let total = 0, withheld = 0
  const nameOf = new Map(folders.map((f) => [f.id, f.name]))
  for (let offset = 0; ; offset += 200) {
    const page = await deps.cache.queryMessages(
      { ...(folder ? { folderId: folder.id } : {}), ...(args.unreadOnly === true ? { read: false } : {}), ...(str('after') ? { since: str('after') } : {}), ...(str('before') ? { before: str('before') } : {}) },
      { offset, limit: 200 },
    )
    for (const m of page.items) {
      if (m.accountId !== deps.account.id) continue
      // Readability first, so an excluded message's text can never decide a count; it is only reported.
      if (!buildMailModelInput(deps.account, m, folders, ['headers']).ok) { withheld++; continue }
      if (from && !`${m.from.address} ${m.from.name ?? ''}`.toLowerCase().includes(from)) continue
      if (needle && !`${m.subject}\n${m.from.address}\n${m.textBody}`.toLowerCase().includes(needle)) continue
      total++
      if (groupBy === 'none') continue
      const key = groupBy === 'sender' ? m.from.address.toLowerCase() : groupBy === 'domain' ? (m.from.address.split('@')[1] ?? '').toLowerCase()
        : groupBy === 'month' ? m.date.slice(0, 7) : (m.folderIds.map((f) => nameOf.get(f) ?? f).join(', ') || '(no folder)')
      groups.set(key, (groups.get(key) ?? 0) + 1)
    }
    if (offset + 200 >= page.total) break
  }
  const lines = [`${total} message${total === 1 ? '' : 's'}${groupBy === 'none' ? '' : `, by ${groupBy}`}.`]
  const ranked = [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  for (const [k, n] of ranked.slice(0, top)) lines.push(`  ${k}: ${n}`)
  if (ranked.length > top) lines.push(`  …and ${ranked.length - top} more.`)
  lines.push(deps.ports.isLocalOnly(deps.account) ? '(Counted over the mail your mail program has downloaded; older mail that was never downloaded is not counted, and there is no server to search for it.)' : deps.windowSince ? `(Counted over mail synced to this device, from ${deps.windowSince.slice(0, 10)} on; older mail on the server is not counted. Use mail_search with scope server to look further back.)` : '(Counted over mail synced to this device.)')
  if (withheld) lines.push(`(${withheld} message${withheld === 1 ? '' : 's'} not counted: excluded from Aielia or account read is off.)`)
  return { ok: true, text: lines.join('\n'), citations: [], readMail: false, withheld, gate }
}

async function catchUpTool(args: Record<string, unknown>, deps: RunDeps, gate: ReadToolGate): Promise<MailToolResult> {
  if (!deps.catchUp) return fail(gate, 'The catch-up review is not available here.')
  const w = typeof args.window === 'string' && args.window.trim() ? args.window.trim().toLowerCase() : undefined
  if (w !== undefined && !['7', '30', '90', '365', 'all'].includes(w)) return fail(gate, `Unknown window "${w}". Use 7, 30, 90, 365 or all.`)
  let r: Awaited<ReturnType<NonNullable<MailReadToolDeps['catchUp']>>>
  try { r = await deps.catchUp(w) } catch (e) { return fail(gate, `The review failed: ${e instanceof Error ? e.message : String(e)}`) }
  const citations: MailToolCitation[] = []
  for (const n of r.needsResponse.slice(0, 20)) {
    const msgs = await threadMessages(n.threadId, deps)
    if (msgs.length > 0) citations.push({ messageId: msgs[msgs.length - 1]!.id, threadId: n.threadId, subject: msgs[0]!.subject })
  }
  // The lines carry thread subjects and one-sentence reasons that a model wrote from mail: they are data, and the turn is now an untrusted-mail turn.
  const text = [...r.summary, ...(r.details.length ? [wrapUntrusted(r.details.join('\n'))] : [])].join('\n')
  return { ok: true, text, citations, readMail: r.details.length > 0, withheld: 0, gate }
}

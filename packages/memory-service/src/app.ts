// The /memory/* HTTP surface (docs/api.md "Agent memory"), as a Hono app. Same routes, statuses and bodies as adapter/memory_api.py; the case
// file spec/memory-rest-cases.json is the proof. Authentication is NOT done here: the app takes an `authorize` port that turns a request into
// the memory owner (`{ userId }`, where `userId` is the full owner key: the Python router builds `<org_id>:<user_id>`) or null for 401.
import { Hono, type Context } from 'hono'
import { landingTier, renderFactsBlock } from '@buildaharness/runtime'
import { EXPORT_AUDIT_LIMIT, STORE_KEYS, TIER_PRIORITY } from './contract'
import { HttpError, validationError } from './http-error'
import { migrateFact, openOwnerMemory, readMemoryConfig, type Fact, type OwnerMemory } from './memory'
import { recordCandidates } from './record'
import { KeyedMutex, type MemoryStore } from './store'
import { parseIntParam, parseLimitQuery, parseProjectQuery, parseRecordBody, parseSessionQuery } from './validate'

export interface MemoryOwner {
  /** The memory owner key. The same string always names the same memory. */
  userId: string
}

export interface MemoryServiceOptions {
  store: MemoryStore
  /** Who is calling: the owner, or null for 401. Called on every request, before anything is read or validated. */
  authorize(request: Request): Promise<MemoryOwner | null> | MemoryOwner | null
  /** Where the feature flags and the write mode are read (each request): `AUDIT_MEMORY_WRITE_GATE`, `AUDIT_MEMORY_AUDIT_LOG`, `AGENT_MEMORY_WRITE_MODE`. Default `process.env`. */
  env?: Record<string, string | undefined>
  /** ISO-8601 time source (default: now, millisecond precision, `Z`). */
  clock?: () => string
  /** Character budget of the rendered facts block (default: the contract's 4000). */
  budgetChars?: number
}

const defaultClock = (): string => new Date().toISOString()

/** The routes, for the 404/405 decision: [method, pattern]. */
const ROUTES: [string, RegExp][] = [
  ['GET', /^\/memory\/facts$/], ['POST', /^\/memory\/facts$/], ['DELETE', /^\/memory\/facts\/[^/]+$/],
  ['GET', /^\/memory\/render$/], ['GET', /^\/memory\/pending$/],
  ['POST', /^\/memory\/pending\/[^/]+\/confirm$/], ['POST', /^\/memory\/pending\/[^/]+\/reject$/],
  ['GET', /^\/memory\/history$/], ['POST', /^\/memory\/history\/[^/]+\/undo$/],
  ['GET', /^\/memory\/export$/], ['GET', /^\/memory\/status$/], ['POST', /^\/memory\/off$/], ['POST', /^\/memory\/on$/],
]

export function createMemoryApp(options: MemoryServiceOptions): Hono {
  const clock = options.clock ?? defaultClock
  // Record requests of one owner run one after another, so the outcome list they report is exactly what they wrote.
  const recordMutex = new KeyedMutex()

  const open = async (c: Context, ownerKey: string): Promise<OwnerMemory> => {
    const { flags, writeMode } = readMemoryConfig(options.env ?? process.env)
    return openOwnerMemory({
      store: options.store, owner: ownerKey, clock, flags, writeMode,
      project: parseProjectQuery(c.req.query('project')),
      budgetChars: options.budgetChars,
    })
  }

  /** Auth first (as FastAPI resolves its dependencies before reading the body), then the handler with this caller's memory. */
  const route = (handler: (m: OwnerMemory, c: Context) => Promise<unknown>) => async (c: Context): Promise<Response> => {
    const owner = await options.authorize(c.req.raw)
    if (!owner || !owner.userId) throw new HttpError(401, 'Not authenticated')
    return c.json(await handler(await open(c, owner.userId), c))
  }

  const app = new Hono()

  app.get('/memory/facts', route(async (m, c) => {
    const sessionId = parseSessionQuery(c.req.query('session_id'))
    const { facts } = await m.service.loadFacts(sessionId, { record: false })
    return { facts, dropped_count: droppedCount(m, facts) }
  }))

  app.get('/memory/render', route(async (m, c) => {
    const sessionId = parseSessionQuery(c.req.query('session_id'))
    const { facts, factsBlock } = await m.service.loadFacts(sessionId, { record: false })
    return { facts_block: factsBlock, dropped_count: droppedCount(m, facts), budget_chars: m.budgetChars }
  }))

  app.post('/memory/facts', route(async (m, c) => {
    const body = await readJson(c)
    const req = parseRecordBody(body)
    if (!m.flags.writeGate) {
      const bad = req.candidates.flatMap((x, i) => (x.source === 'user_asserted' && (x.origin === undefined || x.origin === 'user') ? [] : [i]))
      if (bad.length > 0) {
        throw new HttpError(403, `only user_asserted candidates with a user origin are accepted while the memory write gate (AUDIT_MEMORY_WRITE_GATE) is off; rejected candidate indexes: [${bad.join(', ')}]`)
      }
    }
    return recordMutex.run(m.owner, () => recordCandidates(m, req))
  }))

  app.delete('/memory/facts/:index', route(async (m, c) => {
    const index = parseIntParam(c.req.param('index') as string, 'index')
    const sessionId = parseSessionQuery(c.req.query('session_id'))
    const fact = await m.service.forgetFact(index, sessionId)
    if (!fact) throw new HttpError(404, 'No fact at that index')
    return { forgotten: fact }
  }))

  app.get('/memory/pending', route(async (m) => ({ pending: await m.service.pendingList() })))

  app.post('/memory/pending/:index/confirm', route(async (m, c) => {
    const confirmed = await m.service.confirmPendingFact(parseIntParam(c.req.param('index') as string, 'index'))
    if (!confirmed) throw new HttpError(404, 'No pending fact at that index')
    return { confirmed: confirmed.fact }
  }))

  app.post('/memory/pending/:index/reject', route(async (m, c) => {
    const rejected = await m.service.rejectPendingFact(parseIntParam(c.req.param('index') as string, 'index'))
    if (!rejected) throw new HttpError(404, 'No pending fact at that index')
    return { rejected }
  }))

  app.get('/memory/history', route(async (m, c) => {
    const limit = parseLimitQuery(c.req.query('limit'), 20)
    const log = await m.list<unknown>(STORE_KEYS.audit)
    return { audit_log_enabled: m.flags.auditLog, entries: log.slice(-limit) }
  }))

  app.post('/memory/history/:seq/undo', route(async (m, c) => {
    const result = await m.service.undoAudit(parseIntParam(c.req.param('seq') as string, 'seq'))
    return { ok: result.ok, message: result.message }
  }))

  app.get('/memory/export', route(async (m) => ({
    durable: (await m.list<Fact>(STORE_KEYS.durable)).map(migrateFact),
    pending: await m.service.pendingList(),
    rejected: await m.list<unknown>(STORE_KEYS.rejected),
    retired: (await m.list<Fact>(STORE_KEYS.retired)).map(migrateFact),
    audit: (await m.list<unknown>(STORE_KEYS.audit)).slice(-EXPORT_AUDIT_LIMIT),
  })))

  app.get('/memory/status', route(async (m) => ({
    off: await m.isOff(),
    write_gate: m.flags.writeGate,
    audit_log: m.flags.auditLog,
    write_mode: m.writeMode,
    budget_chars: m.budgetChars,
  })))

  app.post('/memory/off', route(async (m) => { await m.setOff(true); return { off: true } }))
  app.post('/memory/on', route(async (m) => { await m.setOff(false); return { off: false } }))

  // A path that exists under another method is 405, anything else 404 (before authentication, as in FastAPI).
  app.all('*', (c) => {
    const path = new URL(c.req.url).pathname
    const known = ROUTES.some(([, pattern]) => pattern.test(path))
    return c.json({ detail: known ? 'Method Not Allowed' : 'Not Found' }, known ? 405 : 404)
  })

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ detail: err.detail }, err.status as 401)
    console.error('memory-service: unhandled error', err)
    return c.json({ detail: 'Internal Server Error' }, 500)
  })

  return app
}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw validationError(['body'], 'JSON decode error')
  }
}

/** How many in-scope live facts the budgeted render leaves out (the shared `loadFacts` returns the block but not this count for a read-only view). */
function droppedCount(m: OwnerMemory, facts: Fact[]): number {
  const inScope = facts.filter((f) => f.project === undefined || f.project === m.project)
  return renderFactsBlock(inScope, m.budgetChars, { tierOf: (f) => landingTier(f), tierPriority: TIER_PRIORITY }).droppedCount
}

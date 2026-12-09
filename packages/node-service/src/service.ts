// The node service: runs registered code nodes for exported flows. A request names a node and version from the registry
// the operator started the service with, never code or a function. Protocol version 1: POST /v1/run.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { join } from 'node:path'
import type { NodeFunction, NodePorts, NodeRegistry } from '@buildaharness/nodes'
import { approvalStore } from './approvals'
import { createHarnessApi, type HarnessServiceOptions } from './harness-api'
import { fileExperienceStore } from './experience-file'
import { fileStorage } from './store'

export const PROTOCOL = 1
export const MIN_SECRET_LENGTH = 16
export const MAX_BODY_BYTES = 1_000_000

export interface NodeServiceOptions {
  registry: NodeRegistry
  /** Every request must carry it as `Authorization: Bearer`. */
  secret: string
  /** Where node storage and approvals live. */
  dataDir: string
  /** Ports beyond storage, clock and http, e.g. a model client the operator configured. */
  ports?: Partial<NodePorts>
  /** The harness canvas nodes (/v1/harness/*): model client, tool probe, size limits. Runs are files under `dataDir/runs`, the shared experience store `dataDir/experience/store.json`. */
  harness?: HarnessServiceOptions
  /** A request that takes longer than this is answered 504 `timeout` (the work it started is not cancelled). 0 or absent: no limit. */
  requestTimeoutMs?: number
}

export interface Reply {
  status: number
  body: Record<string, unknown>
}

const failure = (status: number, code: string, message: string): Reply => ({ status, body: { status: 'error', code, message } })
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const shortText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200

const FIELDS = new Set(['protocol', 'node', 'version', 'input', 'config', 'run_id', 'step'])

export function createNodeService({ registry, secret, dataDir, ports = {}, harness: harnessOptions = {} }: NodeServiceOptions) {
  if (secret.length < MIN_SECRET_LENGTH) throw new Error(`the node service needs a secret of at least ${MIN_SECRET_LENGTH} characters`)
  const digest = (text: string) => createHash('sha256').update(text).digest()
  const expected = digest(`Bearer ${secret}`)
  const approvals = approvalStore(join(dataDir, 'approvals'))
  const harness = createHarnessApi(join(dataDir, 'runs'), { experienceStore: fileExperienceStore(join(dataDir, 'experience', 'store.json')), ...harnessOptions }, PROTOCOL)
  // one run of a node id at a time, so that a node which reads then writes its storage is not run over itself
  const queues = new Map<string, Promise<unknown>>()

  function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (queues.get(id) ?? Promise.resolve()).then(work, work)
    queues.set(id, next.catch(() => {}))
    return next
  }

  const authorised = (header: string | undefined) => timingSafeEqual(digest(header ?? ''), expected)

  /** Whether the data directory takes a write: the container is unhealthy (503) when it does not, so that it is restarted or looked at. */
  async function health(): Promise<Reply> {
    const probe = join(dataDir, `.health-${randomUUID()}.tmp`)
    try {
      await mkdir(dataDir, { recursive: true, mode: 0o700 })
      await writeFile(probe, 'ok', { mode: 0o600 })
      await rm(probe, { force: true })
      return { status: 200, body: { status: 'ok', protocol: PROTOCOL, store: { writable: true } } }
    } catch (error) {
      const reason = (error as NodeJS.ErrnoException).code ?? 'error'
      return { status: 503, body: { status: 'degraded', protocol: PROTOCOL, store: { writable: false, reason } } }
    }
  }

  async function run(body: unknown): Promise<Reply> {
    if (!isObject(body)) return failure(400, 'bad_request', 'the body must be a JSON object')
    if (body['protocol'] !== PROTOCOL) return failure(400, 'protocol', `this service speaks protocol ${PROTOCOL}`)
    const unknown = Object.keys(body).filter((key) => !FIELDS.has(key))
    if (unknown.length) return failure(400, 'bad_request', `unknown field(s): ${unknown.join(', ')}`)
    const { node: id, version, input, config = {}, run_id: runId, step } = body
    if (!shortText(id) || !Number.isInteger(version) || !isObject(input) || !isObject(config) || !shortText(runId) || !shortText(step)) {
      return failure(400, 'bad_request', 'needs node, version, input, run_id and step, and an object as config if given')
    }
    const node = registry.get(id, version as number)
    if (!node) return failure(404, 'unknown_node', `there is no node "${id}" version ${version}`)
    if (node.spec.kind !== 'code') return failure(400, 'not_a_code_node', `${node.ref} is exported as code of its own, not run here`)
    return inTurn(id, () => call(node, input, config, runId, step))
  }

  async function call(node: NodeFunction, input: object, config: object, runId: string, step: string): Promise<Reply> {
    const available: Partial<NodePorts> = {
      storage: fileStorage(join(dataDir, 'nodes', createHash('sha256').update(node.spec.id).digest('hex'))),
      clock: { now: () => Date.now() },
      http: fetch,
      ...ports,
    }
    const absent = node.spec.ports.filter((port) => available[port] === undefined)
    if (absent.length) return failure(501, 'port', `${node.ref} needs port(s) ${absent.join(', ')}, which this service does not have`)
    let asked: { id: string; answer: string } | undefined
    try {
      const output = await node(input, {
        ports: available,
        config,
        approve: async (request) => {
          asked = await approvals.take({ node: node.ref, runId, step, input: request.input, config })
          return asked.answer === 'approved'
        },
      })
      return { status: 200, body: { status: 'ok', output } }
    } catch (error) {
      // by name and code: a registry the operator loads may carry its own copy of the nodes package
      const code = (error as { name?: string }).name === 'NodeError' ? String((error as { code?: unknown }).code) : 'failed'
      if (code === 'approval' && asked?.answer === 'pending') return { status: 200, body: { status: 'approval_required', approval_id: asked.id } }
      const message = error instanceof Error ? error.message : String(error)
      const status = code === 'input' || code === 'config' ? 400 : code === 'approval' ? 403 : 500
      return failure(status, code, message)
    }
  }

  async function handle(method: string, path: string, authorization: string | undefined, text: () => Promise<string | undefined>): Promise<Reply> {
    // nothing is said about the service to a caller without the secret
    if (!authorised(authorization)) return failure(401, 'unauthorised', 'missing or wrong secret')
    const route = path.split('?')[0]!
    if (method === 'GET' && route === '/v1/health') return health()
    if (route.startsWith('/v1/harness/')) return harness.handle(method, route.slice('/v1/harness/'.length), text)
    if (method !== 'POST' || route !== '/v1/run') return failure(404, 'not_found', 'there is POST /v1/run, GET /v1/health and /v1/harness/*')
    const raw = await text()
    if (raw === undefined) return failure(413, 'too_large', `a request may hold ${MAX_BODY_BYTES} bytes`)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return failure(400, 'bad_request', 'the body is not JSON')
    }
    return run(body)
  }

  return { handle, approvals, harness }
}

/** The body, or undefined once it is longer than allowed (the rest is read and dropped, so the reply can be sent). */
async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    length += (chunk as Buffer).length
    if (length <= MAX_BODY_BYTES) chunks.push(chunk as Buffer)
  }
  return length > MAX_BODY_BYTES ? undefined : Buffer.concat(chunks).toString('utf8')
}

export interface ListenOptions {
  port?: number
  /** Loopback unless `allowRemote` says otherwise (a private container network). */
  host?: string
  allowRemote?: boolean
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost'])

export async function listen(
  options: NodeServiceOptions,
  { port = 0, host = '127.0.0.1', allowRemote = false }: ListenOptions = {},
): Promise<{ server: Server; url: string; drain: (graceMs?: number) => Promise<void> }> {
  if (!allowRemote && !LOOPBACK.has(host)) throw new Error(`"${host}" is reachable from other machines; pass --allow-remote if that is meant`)
  const service = createNodeService(options)
  const limit = options.requestTimeoutMs ?? 0
  // calls in progress: a stopping service waits for them, so that the run files they write are complete
  const inFlight = new Set<Promise<unknown>>()
  const server = createServer((request, response) => {
    const work = service
      .handle(request.method ?? '', request.url ?? '', request.headers.authorization, () => readBody(request))
      .catch((error: unknown) => failure(500, 'failed', error instanceof Error ? error.message : String(error)))
    inFlight.add(work)
    void work.finally(() => inFlight.delete(work))
    let timer: NodeJS.Timeout | undefined
    const late = limit > 0 ? new Promise<Reply>((resolve) => (timer = setTimeout(() => resolve(failure(504, 'timeout', `the request took longer than ${limit} ms`)), limit))) : undefined
    void Promise.race(late ? [work, late] : [work]).then(({ status, body }) => {
      clearTimeout(timer)
      if (response.destroyed) return
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    })
  })
  if (limit > 0) server.requestTimeout = limit
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  const address = server.address() as { port: number }
  /** Stops taking connections, waits (up to `graceMs`) for the calls in progress to finish writing, then closes what is left. */
  async function drain(graceMs = 15_000): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    server.closeIdleConnections()
    let timer: NodeJS.Timeout | undefined
    const grace = new Promise<void>((resolve) => (timer = setTimeout(resolve, graceMs)))
    await Promise.race([Promise.allSettled([...inFlight]).then(() => closed), grace])
    clearTimeout(timer)
    server.closeAllConnections()
  }
  return { server, url: `http://${host.includes(':') ? `[${host}]` : host}:${address.port}`, drain }
}

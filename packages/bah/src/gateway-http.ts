// The gateway on a local port: JSON over HTTP on 127.0.0.1 only, every request needs the bearer token, and a request body is
// limited. Endpoints: POST /v1/tool-calls, POST /v1/usage, GET /v1/status. The answer to a tool call waits for the person when the
// verdict is `ask`.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Gateway } from './gateway.js'

const MAX_BODY = 1024 * 1024

export interface RunningGateway {
  port: number
  token: string
  close(): Promise<void>
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('the request is too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        reject(new Error('the request is not JSON'))
      }
    })
    req.on('error', reject)
  })
}

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

export async function listenGateway(gateway: Gateway, options: { port?: number; token?: string } = {}): Promise<RunningGateway> {
  const token = options.token ?? randomBytes(24).toString('hex')
  const expected = Buffer.from(`Bearer ${token}`)
  const server: Server = createServer((req, res) => {
    void (async () => {
      const given = Buffer.from(req.headers.authorization ?? '')
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return send(res, 401, { error: 'a valid bearer token is required' })
      try {
        if (req.method === 'GET' && req.url === '/v1/status') return send(res, 200, gateway.status())
        if (req.method === 'POST' && req.url === '/v1/usage') {
          const body = (await readJson(req)) as { costUsd?: unknown }
          if (typeof body.costUsd !== 'number') return send(res, 400, { error: 'costUsd must be a number of dollars' })
          return send(res, 200, gateway.report(body.costUsd))
        }
        if (req.method === 'POST' && req.url === '/v1/tool-calls') {
          const body = (await readJson(req)) as { agent?: unknown; tool?: unknown; input?: unknown }
          if (typeof body.tool !== 'string' || body.tool === '') return send(res, 400, { error: 'tool must be the name of the tool' })
          return send(res, 200, await gateway.call({ tool: body.tool, input: body.input, ...(typeof body.agent === 'string' ? { agent: body.agent } : {}) }))
        }
        return send(res, 404, { error: 'not found' })
      } catch (e) {
        return send(res, 400, { error: e instanceof Error ? e.message : String(e) })
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return { port, token, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

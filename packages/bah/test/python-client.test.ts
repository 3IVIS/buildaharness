// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGateway } from '../src/gateway.js'
import { listenGateway, type RunningGateway } from '../src/gateway-http.js'

const PY = join(import.meta.dirname, '../python')
const python = spawnSync('python3', ['--version']).status === 0

describe.skipIf(!python)('the Python client', () => {
  let running: RunningGateway | undefined
  afterEach(async () => {
    await running?.close()
    running = undefined
  })

  it('runs an allowed function, raises Denied for a denied one, reports cost, and fails closed when the gateway is gone', async () => {
    const gateway = createGateway({ policy: { default: 'deny', tools: { read_file: 'allow' }, capUsd: 1 }, audit: () => undefined, ask: async () => 'decline' })
    running = await listenGateway(gateway)
    const script = `
import sys
sys.path.insert(0, ${JSON.stringify(PY)})
from bah_gateway import Gateway, Denied, governed
g = Gateway()
@governed(g, tool="read_file")
def read_file(path): return "read " + path
@governed(g, tool="delete_file")
def delete_file(path): return "deleted " + path
print(read_file("a.txt"))
try:
    delete_file("a.txt")
except Denied as e:
    print("denied:", e)
print(g.report_cost(0.25))
dead = Gateway(url="http://127.0.0.1:1", token="x", timeout=2)
print(dead.check("read_file"))
`
    // asynchronously: the gateway runs in this process, so this process must stay free to answer it
    const run = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
      const child = spawn('python3', ['-c', script], { env: { ...process.env, BAH_GATEWAY_URL: `http://127.0.0.1:${running!.port}`, BAH_GATEWAY_TOKEN: running!.token } })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')))
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')))
      child.on('close', () => resolve({ stdout, stderr }))
    })
    expect(run.stderr).toBe('')
    const lines = run.stdout.trim().split('\n')
    expect(lines[0]).toBe('read a.txt')
    expect(lines[1]).toContain('denied: delete_file: the policy denies this tool')
    expect(lines[2]).toContain("'spentUsd': 0.25")
    expect(lines[3]).toContain('False')
    expect(lines[3]).toContain('the call is not run')
    expect(gateway.status()).toMatchObject({ calls: 2, allowed: 1, denied: 1 })
  }, 20000)

  it('refuses to start without a URL and a token', () => {
    const run = spawnSync('python3', ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(PY)})\nfrom bah_gateway import Gateway\ntry:\n    Gateway()\nexcept ValueError as e:\n    print("refused", e)`], { env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8' })
    expect(run.stdout).toContain('refused a gateway URL and token are needed')
  })
})

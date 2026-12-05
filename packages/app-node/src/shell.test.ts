// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import { tmpdir } from 'node:os'
import { createServer, type Server } from 'node:http'
import { runShellCommand } from './shell.js'
import { resetNetworkContainmentProxiesForTests } from './network-containment.js'

describe('runShellCommand (real subprocess)', () => {
  it('runs the command with the given cwd and reports stdout + exit code 0', async () => {
    const result = await runShellCommand('pwd', process.cwd())
    expect(result.exitCode).toBe(0)
    expect(result.output.trim()).toBe(process.cwd())
    expect(result.timedOut).toBe(false)
  })

  it('reduces env to the allowlist — an injected secret env var never reaches the command', async () => {
    process.env.ASSISTANT_TEST_SECRET = 'super-secret-value'
    try {
      const result = await runShellCommand('echo "[$ASSISTANT_TEST_SECRET]"', process.cwd())
      expect(result.output).not.toContain('super-secret-value')
    } finally {
      delete process.env.ASSISTANT_TEST_SECRET
    }
  })

  it('reports a non-zero exit code as a normal outcome, not a thrown error', async () => {
    const result = await runShellCommand('exit 3', process.cwd())
    expect(result.exitCode).toBe(3)
    expect(result.timedOut).toBe(false)
  })

  it('kills a command exceeding the timeout and reports it as timed out', async () => {
    const result = await runShellCommand('sleep 5', process.cwd(), { timeoutMs: 200 })
    expect(result.timedOut).toBe(true)
    expect(result.exitCode).toBeNull()
  }, 10_000)

  it('still returns after the timeout when a descendant left the process group and holds the output pipes open', async () => {
    // `setsid` puts the sleeper in its own session, out of reach of the group kill; it keeps stdout open.
    const result = await runShellCommand('setsid sleep 4 & sleep 4', process.cwd(), { timeoutMs: 200 })
    expect(result.timedOut).toBe(true)
  }, 3500)

  it('truncates combined stdout/stderr past the byte cap', async () => {
    const result = await runShellCommand('yes x | head -c 5000', process.cwd(), { maxOutputBytes: 100 })
    expect(result.output.endsWith('(truncated)')).toBe(true)
  })
})

// Phase 4 of the internal plan (Decision 6): proves the network
// containment claim directly rather than just documenting intent — a legitimate command with no
// network need is unaffected, an allowlisted host is actually reachable, and a non-allowlisted
// host is actually blocked (not just declined at some earlier approval-prompt stage).
function listenOnLoopback(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('failed to bind test server to a loopback port'))
        return
      }
      resolve(address.port)
    })
  })
}

describe('runShellCommand network containment (Decision 6)', () => {
  afterEach(async () => {
    await resetNetworkContainmentProxiesForTests()
  })

  it('a command with no network need still runs unaffected by containment', async () => {
    const result = await runShellCommand('echo still-works', process.cwd(), { networkAllowlist: ['example.com'] })
    expect(result.exitCode).toBe(0)
    expect(result.output.trim()).toBe('still-works')
  })

  it('reaches an allowlisted host through the loopback proxy', async () => {
    const server = createServer((_req, res) => res.end('ok-from-allowlisted-host'))
    const port = await listenOnLoopback(server)
    try {
      const result = await runShellCommand(`curl -s http://127.0.0.1:${port}/`, process.cwd(), {
        networkAllowlist: ['127.0.0.1'],
      })
      expect(result.exitCode).toBe(0)
      expect(result.output).toContain('ok-from-allowlisted-host')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('actually blocks a request to a host not on the allowlist, rather than just documenting intent', async () => {
    const server = createServer((_req, res) => res.end('should-never-be-reached'))
    const port = await listenOnLoopback(server)
    try {
      const result = await runShellCommand(`curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/`, process.cwd(), {
        networkAllowlist: ['some-other-host.example'],
      })
      expect(result.exitCode).toBe(0)
      expect(result.output.trim()).toBe('403')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('runShellCommand output cap', () => {
  it('bounds a flooding command to the output cap and still reports it', async () => {
    const result = await runShellCommand('yes | head -c 5000000', tmpdir(), { maxOutputBytes: 1000, timeoutMs: 10_000 })
    expect(result.output.length).toBeLessThan(3000)
    expect(result.output).toContain('(truncated)')
  })
})

describe('runShellCommand env option', () => {
  it('passes only the named variables', async () => {
    process.env.APP_NODE_TEST_NAMED = 'named-value'
    try {
      const result = await runShellCommand('echo "[$APP_NODE_TEST_NAMED]"', tmpdir(), { env: ['PATH', 'APP_NODE_TEST_NAMED'] })
      expect(result.output.trim()).toBe('[named-value]')
    } finally {
      delete process.env.APP_NODE_TEST_NAMED
    }
  })
})

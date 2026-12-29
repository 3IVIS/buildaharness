// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { createGateway, parsePolicy, summariseInput, visible, type AuditEntry, type GatewayPolicy } from '../src/gateway.js'
import { listenGateway, type RunningGateway } from '../src/gateway-http.js'

const setup = (policy: GatewayPolicy, answer: 'approve' | 'decline' = 'approve') => {
  const audit: AuditEntry[] = []
  const asked: string[] = []
  const gateway = createGateway({ policy, audit: (e) => void audit.push(e), ask: async (r) => (asked.push(`${r.tool} ${r.summary}`), answer), now: () => new Date('2026-12-17T10:00:00Z') })
  return { gateway, audit, asked }
}

describe('the gateway decisions', () => {
  it('allows and denies by the policy without asking, and asks for the rest', async () => {
    const { gateway, audit, asked } = setup({ default: 'ask', tools: { read_file: 'allow', run_shell: 'deny' } })
    expect((await gateway.call({ tool: 'read_file', input: { path: 'a' } })).decision).toBe('allow')
    expect((await gateway.call({ tool: 'run_shell', input: 'ls' })).decision).toBe('deny')
    expect(asked).toEqual([])
    expect((await gateway.call({ tool: 'write_file', input: { path: 'b' } })).decision).toBe('allow')
    expect(asked).toEqual(['write_file {"path":"b"}'])
    expect(audit.map((a) => [a.tool, a.verdict, a.decision])).toEqual([['read_file', 'allow', 'allow'], ['run_shell', 'deny', 'deny'], ['write_file', 'ask', 'allow']])
  })

  it('denies when the person declines, and when asking fails', async () => {
    expect((await setup({ default: 'ask', tools: {} }, 'decline').gateway.call({ tool: 'x' })).decision).toBe('deny')
    const failing = createGateway({ policy: { default: 'ask', tools: {} }, audit: () => undefined, ask: async () => { throw new Error('no terminal') } })
    expect((await failing.call({ tool: 'x' })).decision).toBe('deny')
  })

  it('stops every call once the reported spend reaches the cap, even a tool the policy allows', async () => {
    const { gateway } = setup({ default: 'allow', tools: {}, capUsd: 1 })
    expect((await gateway.call({ tool: 'read_file' })).decision).toBe('allow')
    expect(gateway.report(0.4)).toEqual({ spentUsd: 0.4, capReached: false })
    expect(gateway.report(0.6).capReached).toBe(true)
    const after = await gateway.call({ tool: 'read_file' })
    expect(after.decision).toBe('deny')
    expect(after.reason).toContain('spending cap')
    expect(gateway.status()).toMatchObject({ calls: 2, allowed: 1, denied: 1, capReached: true })
  })

  it('keeps a secret out of the audit and the question, and truncates long input', () => {
    expect(summariseInput({ headers: { authorization: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789' } })).toContain('withheld')
    expect(summariseInput('x'.repeat(2000)).length).toBeLessThan(600)
  })

  it('reads a policy file and refuses a malformed one', () => {
    expect(parsePolicy({ tools: { a: 'allow' }, capUsd: 2 })).toEqual({ ok: true, policy: { default: 'ask', tools: { a: 'allow' }, capUsd: 2 } })
    expect(parsePolicy({ default: 'sometimes' }).ok).toBe(false)
    expect(parsePolicy({ tools: { a: 'maybe' } }).ok).toBe(false)
    expect(parsePolicy({ capUsd: -1 }).ok).toBe(false)
    expect(parsePolicy([]).ok).toBe(false)
  })
})

describe('limits on calls that carry no cost', () => {
  it('charges the assumed cost of each allowed call, denies the call that would pass the cap, and audits the charge', async () => {
    const { gateway, audit } = setup({ default: 'allow', tools: {}, capUsd: 0.25, callCostUsd: { search: 0.1, read_file: 0 } })
    expect((await gateway.call({ tool: 'search' })).decision).toBe('allow')
    expect((await gateway.call({ tool: 'search' })).decision).toBe('allow')
    expect(gateway.status().spentUsd).toBeCloseTo(0.2)
    const third = await gateway.call({ tool: 'search' })
    expect(third.decision).toBe('deny')
    expect(third.reason).toContain('would pass the spending cap')
    expect((await gateway.call({ tool: 'read_file' })).decision).toBe('allow')
    expect(audit.map((a) => a.chargedUsd)).toEqual([0.1, 0.1, undefined, undefined])
    expect(gateway.status().spentUsd).toBeCloseTo(0.2)
  })

  it('allows at most maxCalls calls, and a denied call does not count against it', async () => {
    const { gateway } = setup({ default: 'allow', tools: { run_shell: 'deny' }, maxCalls: 2 })
    expect((await gateway.call({ tool: 'a' })).decision).toBe('allow')
    expect((await gateway.call({ tool: 'run_shell' })).decision).toBe('deny')
    expect((await gateway.call({ tool: 'b' })).decision).toBe('allow')
    const over = await gateway.call({ tool: 'c' })
    expect(over.decision).toBe('deny')
    expect(over.reason).toContain('limit of 2 calls')
    expect(gateway.status()).toMatchObject({ maxCalls: 2, allowed: 2 })
  })

  it('reads the two policy fields and refuses a bad one', () => {
    expect(parsePolicy({ callCostUsd: { a: 0.01 }, maxCalls: 5 })).toEqual({ ok: true, policy: { default: 'ask', tools: {}, callCostUsd: { a: 0.01 }, maxCalls: 5 } })
    expect(parsePolicy({ callCostUsd: { a: -1 } }).ok).toBe(false)
    expect(parsePolicy({ callCostUsd: [] }).ok).toBe(false)
    expect(parsePolicy({ maxCalls: 1.5 }).ok).toBe(false)
    expect(parsePolicy({ maxCalls: -1 }).ok).toBe(false)
  })
})

describe('the gateway on a port', () => {
  let running: RunningGateway | undefined
  afterEach(async () => {
    await running?.close()
    running = undefined
  })

  it('needs the token, answers tool calls and usage, and waits for the person when it asks', async () => {
    const { gateway } = setup({ default: 'ask', tools: { read_file: 'allow' }, capUsd: 0.5 })
    running = await listenGateway(gateway)
    const base = `http://127.0.0.1:${running.port}`
    const auth = { authorization: `Bearer ${running.token}`, 'content-type': 'application/json' }
    expect((await fetch(`${base}/v1/status`)).status).toBe(401)
    expect((await fetch(`${base}/v1/status`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401)
    const call = await (await fetch(`${base}/v1/tool-calls`, { method: 'POST', headers: auth, body: JSON.stringify({ agent: 'a1', tool: 'read_file', input: { path: 'x' } }) })).json()
    expect(call).toMatchObject({ decision: 'allow' })
    const asked = await (await fetch(`${base}/v1/tool-calls`, { method: 'POST', headers: auth, body: JSON.stringify({ tool: 'write_file' }) })).json()
    expect(asked).toMatchObject({ decision: 'allow', reason: 'approved by the person' })
    expect(await (await fetch(`${base}/v1/usage`, { method: 'POST', headers: auth, body: JSON.stringify({ costUsd: 0.6 }) })).json()).toMatchObject({ capReached: true })
    expect((await fetch(`${base}/v1/tool-calls`, { method: 'POST', headers: auth, body: JSON.stringify({}) })).status).toBe(400)
    expect(await (await fetch(`${base}/v1/status`, { headers: auth })).json()).toMatchObject({ calls: 2, capReached: true })
  })
})

describe('asking on the terminal', () => {
  it('says no, and does not stop the process, when there is no terminal to ask on', async () => {
    const { askOnTerminal } = await import('../src/gateway-cli.js')
    // a path that cannot be opened fails the way a missing /dev/tty does (an error event on the stream, re-emitted by the interface)
    expect(await askOnTerminal('Allow it?', 5000, '/nonexistent-folder/tty')).toBe(false)
    expect(await askOnTerminal('Allow it?', 5000, '/nonexistent-folder/tty')).toBe(false)
  })
})

describe('bah gateway', () => {
  it('refuses a missing or malformed policy and starts on a good one, asking through the given prompt', async () => {
    const { startGateway } = await import('../src/gateway-cli.js')
    const { mkdtemp, rm, writeFile, readFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    expect((await startGateway([])).ok).toBe(false)
    const dir = await mkdtemp(join(tmpdir(), 'bah-gw-'))
    try {
      await writeFile(join(dir, 'bad.json'), '{"default":"sometimes"}')
      const bad = await startGateway(['--policy', join(dir, 'bad.json')])
      expect(bad.ok).toBe(false)
      await writeFile(join(dir, 'ok.json'), JSON.stringify({ default: 'ask', tools: { read_file: 'allow' } }))
      const lines: string[] = []
      const asked: string[] = []
      const started = await startGateway(['--policy', join(dir, 'ok.json'), '--audit', join(dir, 'audit.jsonl')], { prompt: async (q) => (asked.push(q), true), note: (l) => void lines.push(l) })
      if (!started.ok) throw new Error(started.message)
      const { running } = started.run
      try {
        const headers = { authorization: `Bearer ${running.token}`, 'content-type': 'application/json' }
        await fetch(`http://127.0.0.1:${running.port}/v1/tool-calls`, { method: 'POST', headers, body: JSON.stringify({ agent: 'demo', tool: 'write_file', input: { path: 'a.txt' } }) })
        expect(asked[0]).toContain('demo wants to use write_file')
        const audit = (await readFile(join(dir, 'audit.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
        expect(audit).toEqual([expect.objectContaining({ tool: 'write_file', verdict: 'ask', decision: 'allow' })])
        expect(lines.join('\n')).toContain('Bearer token:')
      } finally {
        await running.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('the gateway, against ways round it', () => {
  const held = (policy: GatewayPolicy) => {
    const answers: ((a: 'approve' | 'decline') => void)[] = []
    const gateway = createGateway({ policy, audit: () => undefined, ask: () => new Promise((r) => void answers.push(r)) })
    return { gateway, answers }
  }

  it('counts calls still waiting for an answer towards both limits', async () => {
    for (const policy of [{ default: 'ask' as const, tools: {}, maxCalls: 1 }, { default: 'ask' as const, tools: {}, capUsd: 1, callCostUsd: { pay: 0.9 } }]) {
      const { gateway, answers } = held(policy)
      const calls = [1, 2, 3].map(() => gateway.call({ tool: 'pay' }))
      expect(answers.length).toBe(1)
      answers[0]!('approve')
      expect((await Promise.all(calls)).filter((c) => c.decision === 'allow').length).toBe(1)
    }
  })

  it('denies an approved call when the cap was reached while it waited', async () => {
    const { gateway, answers } = held({ default: 'ask', tools: {}, capUsd: 1 })
    const call = gateway.call({ tool: 'x' })
    gateway.report(5)
    answers[0]!('approve')
    expect((await call).decision).toBe('deny')
  })

  it('treats a tool named like an object property as unnamed', async () => {
    const { gateway, asked } = setup({ default: 'deny', tools: {} })
    for (const tool of ['constructor', 'toString', '__proto__']) expect((await gateway.call({ tool })).decision).toBe('deny')
    expect(asked).toEqual([])
  })

  it('writes control characters out, and withholds a password', () => {
    expect(visible('rm\r\u001b[2K\u202eok')).toBe('rm\\u000d\\u001b[2K\\u202eok')
    expect(summariseInput({ password: 'hunter2' })).toContain('withheld')
  })

  it('refuses a misspelled policy key', () => {
    expect(parsePolicy({ default: 'allow', capUSD: 0 })).toMatchObject({ ok: false })
  })

  it('takes one answer for one question, and ignores what was typed before it', async () => {
    const { PassThrough } = await import('node:stream')
    const { createAsker } = await import('../src/gateway-cli.js')
    const input = new PassThrough()
    const asker = createAsker(input, new PassThrough(), 200)
    input.write('y\n')
    await new Promise((r) => setTimeout(r, 20))
    const first = asker.ask('one?')
    const second = asker.ask('two?')
    await new Promise((r) => setTimeout(r, 20))
    input.write('y\ny\n')
    expect(await first).toBe(true)
    expect(await second).toBe(false)
    asker.close()
  })
})

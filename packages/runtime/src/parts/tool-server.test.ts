import type { ReminderFileRecord } from './tool-server-reminders'
import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import {
  createToolGateClient, createToolServerStager, createReminderFile, runGatedTool, createToolFailureInjector, createToolHandlers, toolText,
  type ToolHandlerPorts,
  type GateSocket,
} from '../tool-server'

function memFs() {
  const files = new Map<string, string>()
  return {
    files,
    readTextFile: async (p: string) => files.get(p),
    writeTextFile: async (p: string, c: string) => { files.set(p, c) },
    removeFile: async (p: string) => { files.delete(p) },
    mkdir: async () => {},
    readDir: async (p: string) => [...files.keys()].filter((k) => k.startsWith(`${p}/`)).map((k) => k.slice(p.length + 1)),
  }
}

class FakeSocket extends EventEmitter {
  destroyed = false
  connecting = false
  written: string[] = []
  reply: ((line: string) => string | undefined) | undefined
  write(data: string) {
    this.written.push(data)
    const out = this.reply?.(data)
    if (out !== undefined) queueMicrotask(() => this.emit('data', Buffer.from(out)))
    return true
  }
  destroy() { this.destroyed = true }
}

describe('createToolGateClient', () => {
  it('allows when there is no port and never connects', async () => {
    let connected = 0
    const c = createToolGateClient({ port: () => undefined, connect: () => { connected++; return new FakeSocket() as unknown as GateSocket } })
    expect(await c.requestToolGate('read_file', {})).toEqual({ decision: 'allow' })
    expect(await c.requestToolExecution('fetch_url', {})).toBeUndefined()
    expect(connected).toBe(0)
  })
  it('round-trips over one reused connection and sends results compactly', async () => {
    const s = new FakeSocket()
    s.reply = (line) => (JSON.parse(line).kind === 'result' ? '{}\n' : '{"decision":"deny","reason":"no"}\n')
    let connects = 0
    const c = createToolGateClient({ port: () => 5, connect: () => { connects++; return s as unknown as GateSocket } })
    expect(await c.requestToolGate('read_file', { path: 'a' })).toEqual({ decision: 'deny', reason: 'no' })
    await c.reportToolResult('read_file', { path: 'a' }, 'x'.repeat(7000), false, true)
    expect(connects).toBe(1)
    const sent = JSON.parse(s.written[1])
    expect(sent).toMatchObject({ kind: 'result', ok: false, notFound: true })
    expect(sent.text).toHaveLength(6000)
    await c.reportToolResult('t', {}, 'ok')
    expect(JSON.parse(s.written[2])).toEqual({ kind: 'result', tool: 't', input: {}, text: 'ok' })
  })
  it('fails open on an unparseable answer, a connect throw and silence', async () => {
    const s = new FakeSocket()
    s.reply = () => 'not json\n'
    const c = createToolGateClient({ port: () => 5, connect: () => s as unknown as GateSocket })
    expect(await c.requestToolGate('t', {})).toEqual({ decision: 'allow' })
    const c2 = createToolGateClient({ port: () => 5, connect: () => { throw new Error('refused') } })
    expect(await c2.requestToolGate('t', {})).toEqual({ decision: 'allow' })
    const silent = new FakeSocket()
    const c3 = createToolGateClient({ port: () => 5, connect: () => silent as unknown as GateSocket, gateTimeoutMs: 10 })
    expect(await c3.requestToolGate('t', {})).toEqual({ decision: 'allow' })
    expect(silent.destroyed).toBe(true)
  })
  it('requestToolExecution returns the text, undefined when declined, and throws the parent error', async () => {
    const answers = ['{"handled":true,"text":"page"}\n', '{"handled":false}\n', '{"handled":true,"error":"boom"}\n']
    const s = new FakeSocket()
    s.reply = () => answers.shift()
    const c = createToolGateClient({ port: () => 5, connect: () => s as unknown as GateSocket })
    expect(await c.requestToolExecution('fetch_url', {})).toBe('page')
    expect(await c.requestToolExecution('fetch_url', {})).toBeUndefined()
    await expect(c.requestToolExecution('fetch_url', {})).rejects.toThrow('boom')
  })
})

describe('createToolServerStager', () => {
  it('writes a record, chains the second to the first, and keeps unknown fields', async () => {
    const fs = memFs()
    let n = 0
    const st = createToolServerStager({ fs, newId: () => `id${++n}`, now: () => 'T' })
    const [a, b] = await Promise.all([st.stage('/w', { kind: 'write', path: 'p', content: 'c' }), st.stage('/w', { kind: 'shell', command: 'x' })])
    expect([a.id, b.id]).toEqual(['id1', 'id2'])
    const first = JSON.parse(fs.files.get('/w/.pending-actions/id1.json')!)
    const second = JSON.parse(fs.files.get('/w/.pending-actions/id2.json')!)
    expect(first).toMatchObject({ id: 'id1', kind: 'write', path: 'p', nextPendingActionId: 'id2' })
    expect(second.chainedFrom).toBe(true)
  })
  it('starts its own chain when the earlier record is gone', async () => {
    const fs = memFs()
    let n = 0
    const st = createToolServerStager({ fs, newId: () => `id${++n}` })
    await st.stage('/w', { kind: 'write', path: 'p', content: 'c' })
    fs.files.delete('/w/.pending-actions/id1.json')
    await st.stage('/w', { kind: 'write', path: 'q', content: 'c' })
    expect(JSON.parse(fs.files.get('/w/.pending-actions/id2.json')!).chainedFrom).toBeUndefined()
  })
})

describe('createReminderFile', () => {
  it('serializes creates and writes the key/value entry', async () => {
    const files = new Map<string, string>()
    let n = 0
    const r = createReminderFile({ readTextFile: async (p) => files.get(p), writeFileAtomic: async (p, c) => { files.set(p, c) }, newId: () => `r${++n}`, now: () => 'T' })
    await Promise.all([r.create('/f', 'a'), r.create('/f', 'b')])
    const entry = JSON.parse(files.get('/f')!)
    expect(entry.key).toBe('reminders')
    expect(entry.value.map((x: { rawText: string }) => x.rawText)).toEqual(['a', 'b'])
    expect(await r.read('/missing')).toEqual([])
  })
})

describe('runGatedTool', () => {
  const reports: unknown[][] = []
  const ports = (decision: string) => ({
    requestToolGate: async () => ({ decision, reason: 'why' }),
    reportToolResult: async (...a: unknown[]) => { reports.push(a) },
  })
  it('refuses on deny without running', async () => {
    let ran = false
    const out = await runGatedTool(ports('deny'), 't', {}, async () => { ran = true; return { text: 'x' } })
    expect(out).toEqual({ content: [{ type: 'text', text: 'Denied: why' }], isError: true })
    expect(ran).toBe(false)
  })
  it('reports an outcome, and reports a throw as a failed call', async () => {
    reports.length = 0
    expect(await runGatedTool(ports('allow'), 't', { a: 1 }, async () => ({ text: 'ok', report: {} }))).toEqual(toolText('ok'))
    expect(reports[0]).toEqual(['t', { a: 1 }, 'ok', true, false])
    const out = await runGatedTool(ports('allow'), 't', {}, async () => { throw new Error('bad') })
    expect(out).toEqual({ content: [{ type: 'text', text: 'Error: bad' }], isError: true })
    expect(reports[1]).toEqual(['t', {}, 'Error: bad', false])
    reports.length = 0
    await runGatedTool(ports('allow'), 't', {}, async () => ({ text: 'quiet' }))
    expect(reports).toHaveLength(0)
  })
})

describe('createToolFailureInjector', () => {
  it('is inert unset, takes N failures with the symptom, and resets', () => {
    const i = createToolFailureInjector()
    expect(i.take({})).toBeUndefined()
    const env = { BENCHMARK_TOOL_FAILURE: '{"remaining":2,"symptom":"s"}' }
    expect([i.take(env), i.take(env), i.take(env)]).toEqual(['s', 's', undefined])
    i.reset()
    expect(i.take({ BENCHMARK_TOOL_FAILURE: '{"remaining":1}' })).toContain('injected')
    expect(i.take({ BENCHMARK_TOOL_FAILURE: '{bad' })).toBeUndefined()
  })
})

describe('createToolHandlers', () => {
  function setup(over: Partial<ToolHandlerPorts> = {}) {
    const reported: unknown[][] = []
    const staged: unknown[] = []
    const files = new Map<string, string>([['/w/a.txt', 'hello']])
    const ports: ToolHandlerPorts = {
      reportToolResult: async (...a) => { reported.push(a) },
      resolvePath: async (p) => { if (p.startsWith('..')) throw new Error('outside'); return `/w/${p}` },
      readTextFile: async (p) => files.get(p),
      listNames: async () => ['a.txt', 'b.txt'],
      stage: async (payload) => { staged.push(payload); return { id: 'id1' } },
      delegate: async () => undefined,
      fetchText: async () => 'page',
      tagUntrusted: (t) => `<u>${t}</u>`,
      search: async (q) => `<u>${q}</u>`,
      isEmailAddress: (v) => v.includes('@'),
      ...over,
    }
    return { h: createToolHandlers(ports), reported, staged }
  }

  it('reports a created reminder to the parent, which records it for the reply audit', async () => {
    const { h, reported } = setup({ reminders: { file: '/r', create: async () => ({ id: 'r1', rawText: 'call', createdAt: 'T', dueAt: null, done: false }), read: async () => [] } })
    const result = await runGatedTool({ requestToolGate: async () => ({ decision: 'allow' }), reportToolResult: async (...a) => { reported.push(a) } }, 'create_reminder', { text: 'call' }, () => h.createReminder('call'))
    expect(result.isError).toBeUndefined()
    expect(reported).toEqual([['create_reminder', { text: 'call' }, expect.stringContaining('Reminder created'), true, false]])
  })

  it('reads a file and marks a missing one negative', async () => {
    const { h } = setup()
    expect(await h.readFile('a.txt')).toEqual({ text: 'hello', report: {} })
    expect(await h.readFile('nope.txt')).toEqual({ text: 'File not found: nope.txt', isError: true, report: { ok: false, notFound: true } })
  })

  it('fails the first calls with an injected symptom', async () => {
    const { h } = setup({ takeInjectedFailure: () => 'boom' })
    expect((await h.listDirectory('.')).text).toBe('Error: boom')
  })

  it('lists names joined by newline', async () => {
    expect((await setup().h.listDirectory('.')).text).toBe('a.txt\nb.txt')
  })

  it('stages a write, a shell command and an email, and refuses before staging', async () => {
    const { h, staged } = setup()
    await h.readFile('a.txt')
    expect((await h.stageWrite('a.txt', 'x')).content[0].text).toContain('Staged a write to "a.txt" (id: id1)')
    expect((await h.stageShell('ls', undefined)).content[0].text).toContain('in "/w/."')
    expect((await h.stageEmail({ to: 'a@b', subject: 's', body: 'b', cc: 'c@d' })).content[0].text).toContain('Staged an email to a@b')
    expect(staged).toEqual([{ kind: 'write', path: 'a.txt', content: 'x' }, { kind: 'shell', command: 'ls', cwd: '/w/.' }, { kind: 'email', to: 'a@b', subject: 's', body: 'b', cc: 'c@d' }])
    const before = staged.length
    expect((await h.stageWrite('../x', 'y')).isError).toBe(true)
    const bad = await h.stageEmail({ to: 'a@b', subject: 's', body: 'b', bcc: 'nope' })
    expect(bad.content[0].text).toBe('Error: "bcc" is not a valid email address: nope')
    expect(staged.length).toBe(before)
  })

  it('does not stage an email that still has a gap or an unverified mark, in the subject or the body', async () => {
    const { h, staged } = setup()
    for (const m of [
      { subject: 's', body: 'See you on [[GAP: which day?]].' },
      { subject: '[[GAP: subject?]]', body: 'b' },
      { subject: 's', body: 'It costs 40. [unverified: the thread does not back this]' },
    ]) {
      const r = await h.stageEmail({ to: 'a@b', ...m })
      expect(r.isError).toBe(true)
      expect(r.content[0].text).toMatch(/gap to fill in|marked as unverified/)
    }
    expect(staged).toEqual([])
  })

  it('fetches with the page raw to the parent and tagged to the model, or takes the parent\'s answer', async () => {
    const a = setup()
    expect((await a.h.fetchUrl('u')).text).toBe('<u>page</u>')
    expect(a.reported[0]).toEqual(['fetch_url', { url: 'u' }, 'page'])
    const b = setup({ delegate: async () => 'finished' })
    expect((await b.h.fetchUrl('u')).text).toBe('finished')
    expect(b.reported).toEqual([])
  })

  it('recall_memory reports unavailable without the parent', async () => {
    expect((await setup().h.recallMemory(undefined)).isError).toBe(true)
    const r = setup({ delegate: async (t, i) => `${t}:${JSON.stringify(i)}` })
    expect((await r.h.recallMemory('d1')).text).toBe('recall_memory:{"id":"d1"}')
  })

  it('creates and lists reminders', async () => {
    const list: { id: string; rawText: string; createdAt: string; dueAt: null; done: boolean }[] = []
    const reminders = {
      file: '/r.json',
      create: async (_f: string, t: string) => { const r = { id: 'r1', rawText: t, createdAt: '', dueAt: null, done: false }; list.push(r); return r },
      read: async () => list,
    }
    const { h, reported } = setup({ reminders })
    expect((await h.listReminders()).text).toBe('No reminders yet.')
    expect((await h.createReminder('call mom')).text).toBe('Reminder created: "call mom" (id r1).')
    expect((await h.listReminders()).text).toBe('- call mom')
    expect(list.length).toBe(1)
    expect(reported).toEqual([])
  })

  it('refuses a write over a file it has not read, and stages nothing', async () => {
    const { h, staged } = setup()
    const r = await h.stageWrite('a.txt', 'x')
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain('has not been read')
    expect(staged).toEqual([])
    expect((await h.stageWrite('new.txt', 'x')).isError).toBeUndefined()
  })

  it('keeps the end-of-file newline of the file it writes over', async () => {
    const { h, staged } = setup({ readTextFile: async () => 'one\ntwo\n' })
    await h.readFile('a.txt')
    await h.stageWrite('a.txt', 'one\nthree')
    expect(staged).toEqual([{ kind: 'write', path: 'a.txt', content: 'one\nthree\n' }])
  })

  it('keeps a due time when it has a clock, and lists it', async () => {
    const list: ReminderFileRecord[] = []
    const reminders = {
      file: '/r.json',
      create: async (_f: string, t: string, dueAt: string | null) => { const r = { id: 'r1', rawText: t, createdAt: '', dueAt, done: false }; list.push(r); return r },
      read: async () => list,
      clock: () => new Date('2026-03-05T12:00'),
    }
    const { h } = setup({ reminders })
    expect((await h.createReminder('call mom', '2026-03-06T09:00')).text).toBe('Reminder created: "call mom", due 2026-03-06T09:00 (id r1).')
    expect(list[0].dueAt).toBe(new Date('2026-03-06T09:00').toISOString())
    expect((await h.listReminders()).text).toBe('- call mom (due 2026-03-06T09:00)')
    await expect(h.createReminder('late', '2026-03-01T09:00')).rejects.toThrow(/passed/)
  })

})

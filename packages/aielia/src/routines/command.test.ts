import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILLMClient } from '@buildaharness/runtime'
import { DEFAULT_CONFIG } from '../config.js'
import type { EmailMessage } from '../email.js'
import { createCliRoutines, runRoutinesDaemon } from './cli-host.js'
import { parseRoutinesCommand, routineRunLine, runRoutinesCommand } from './command.js'
import { createRoutine, type Routine, type RoutineRun } from './model.js'

let dir: string | undefined
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = undefined })

const mailing: Routine = {
  ...createRoutine({ id: 'seeds', name: 'Seed news' }),
  steps: [
    { id: 'draft', order: 0, title: 'Draft', type: 'write_email', instructions: 'Say hello.', inputs: [] },
    { id: 'send', order: 1, title: 'Send', type: 'send_email', draft: 'draft', to: ['sam@example.org'] },
  ],
}

const client = { callChatStructured: async () => ({ content: JSON.stringify({ subject: 'Seeds', body: 'New seeds.' }) }) } as unknown as ILLMClient

async function host(o: { sends?: boolean; now?: () => number; emailFrom?: string } = {}) {
  dir ??= await mkdtemp(join(tmpdir(), 'routines-cli-'))
  const sent: EmailMessage[] = []
  const logged: string[] = []
  const made = createCliRoutines({
    dataDir: dir,
    config: { ...DEFAULT_CONFIG, llmBackend: 'claude-cli', ...(o.emailFrom && { emailFrom: o.emailFrom }) },
    client,
    ...(o.sends !== false && { sendEmail: async (m: EmailMessage) => { sent.push(m); return { provider: 'smtp' as const } } }),
    log: (line) => logged.push(line),
    ...(o.now && { now: o.now }),
  })
  const run = (line: string) => runRoutinesCommand(parseRoutinesCommand(line.split(' ')), made)
  return { ...made, run, sent, logged }
}

describe('routines commands', () => {
  it('switches "email me" on only where the own address is known, and keeps it for the next process', async () => {
    const without = await host()
    expect((await without.run('email-me on')).ok).toBe(false)
    const first = await host({ emailFrom: 'me@example.org' })
    expect((await first.run('email-me')).text).toMatch(/^Off\. .*me@example\.org/)
    expect((await first.run('email-me on')).text).toMatch(/^On\. .*me@example\.org/)
    expect((await (await host({ emailFrom: 'me@example.org' })).run('email-me')).text).toMatch(/^On\./)
    expect((await first.run('email-me off')).text).toMatch(/^Off\./)
    expect(first.sent).toEqual([])
  })

  it('says what is wrong with a file it cannot read or write, not to try again', async () => {
    const h = await host()
    const at = join(tmpdir(), 'no-such-folder-for-routines', 'x.json')
    expect((await runRoutinesCommand({ kind: 'import', file: at }, h)).text).toMatch(/Could not read .*no such file/)
    expect((await runRoutinesCommand({ kind: 'export', file: at }, h)).text).toMatch(/Could not write .*no such file/)
  })

  it('reads the words, and refuses what it does not know', () => {
    expect(parseRoutinesCommand([])).toEqual({ kind: 'list' })
    expect(parseRoutinesCommand(['run', 'Seed', 'news'])).toEqual({ kind: 'run', routine: 'Seed news' })
    expect(parseRoutinesCommand(['test', '--as-is', 'Seed', 'news'])).toEqual({ kind: 'test', routine: 'Seed news', asIs: true })
    expect(parseRoutinesCommand(['test', '--as-is']).kind).toBe('error')
    expect(parseRoutinesCommand(['email-me', 'on'])).toEqual({ kind: 'email-me', on: true })
    expect(parseRoutinesCommand(['email-me', 'someone@else.org']).kind).toBe('error')
    expect(parseRoutinesCommand(['approve', 'r1', 'abc'])).toEqual({ kind: 'approve', run: 'r1', code: 'abc' })
    for (const words of [['run'], ['send', 'r1'], ['pause', 'r1']]) expect(parseRoutinesCommand(words).kind).toBe('error')
  })

  it('sends only after the person typed the code of exactly what waits, also from a new process', async () => {
    const first = await host()
    await first.store.update('seeds', () => mailing)
    expect((await first.run('test Seed news')).text).toContain('done (test)')
    expect(first.sent).toEqual([])
    expect((await first.run('run seeds')).text).toContain('waiting for approval')

    const later = await host()
    const [waiting] = (await later.store.runsOf('seeds')).filter((r) => r.state === 'waiting_for_approval')
    const shown = (await later.run(`approve ${waiting!.id}`)).text
    expect(shown).toContain('sam@example.org')
    expect(shown).toContain('New seeds.')
    const code = shown.match(/routines approve \S+ (\w+)/)![1]!
    expect((await later.run(`approve ${waiting!.id} 0000000000`)).ok).toBe(false)
    expect((await (await host({ sends: false })).run(`approve ${waiting!.id} ${code}`)).text).toContain('stays waiting')
    expect(later.sent).toEqual([])
    expect((await later.run(`approve ${waiting!.id} ${code}`)).text).toContain('done')
    expect(later.sent).toMatchObject([{ to: 'sam@example.org', subject: 'Seeds', body: 'New seeds.' }])
    expect((await later.run('history')).text).toContain('Seed news')
  })

  it('will not run or switch on a routine that lacks something, and imports switched off', async () => {
    const h = await host()
    await h.store.update('seeds', () => ({ ...mailing, limits: { runMinutes: 10 } }))
    for (const verb of ['on', 'run', 'test']) expect((await h.run(`${verb} seeds`)).text).toContain('spend cap')
    expect((await h.run('show seeds')).text).toContain('Missing:')

    const file = join(dir!, 'out.json')
    await h.run(`export ${file} seeds`)
    expect(await readFile(file, 'utf8')).toContain('Seed news')
    expect((await h.run(`import ${file}`)).text).toContain('switched off')
    expect((await h.store.list()).items).toHaveLength(2)
  })

  it('the daemon runs what is due, keeps a note and stops when told', async () => {
    let time = Date.parse('2026-03-02T00:00:00Z')
    const h = await host({ now: () => time })
    await h.store.update('seeds', () => ({
      ...createRoutine({ id: 'seeds', name: 'Seed news' }),
      schedule: { rule: { kind: 'hours', every: 1 }, missed: 'run_once' },
      steps: [{ id: 'keep', order: 0, title: 'Keep', type: 'save_note', noteTitle: 'Water', inputs: [] }],
    }))
    expect((await h.run('on seeds')).ok).toBe(true)
    time += 3_600_000
    const stop = new AbortController()
    await runRoutinesDaemon(h, { signal: stop.signal, everyMs: 1, log: (line) => { h.logged.push(line); if (line.includes('done')) stop.abort() } })
    expect(h.logged.join('\n')).toContain('note saved')
    expect((await h.store.runsOf('seeds')).map((r) => r.state)).toEqual(['done'])
    await h.run('pause')
    expect((await h.run('list')).text).toContain('paused')
  })
})

describe('what a run cost', () => {
  it('shows a cost under a cent, on the run line as on the screens', () => {
    const run = { id: 'r1', routineId: 'seeds', trigger: 'manual', state: 'done', startedAt: 0, costUsd: 0.002 } as unknown as RoutineRun
    expect(routineRunLine(run, 'Seed news')).toContain(', $0.002')
  })
})

// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { PassThrough } from 'node:stream'
import { mkdtemp, rm, stat, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { createApprovals, createAppSession, createJobRunner, memoryStore, type ActionKind, type AppIdentity } from '@buildaharness/runtime'
import { createCliHost } from './host.js'
import { formatDecision, formatDecisionResult, reviewDecision, runAppJob } from './app-render.js'
import { fileSettingsStore } from './settings-store.js'

const identity: AppIdentity = { id: 'app', name: 'App', version: '1', envPrefix: 'APP' }
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

function setup(options: { nonInteractive?: 'decline' } = {}) {
  const input = new PassThrough()
  const output = new PassThrough()
  let text = ''
  output.on('data', (c) => (text += String(c)))
  const host = createCliHost({ identity, input, output, env: {}, ...options })
  let applied: string[] = []
  const kind: ActionKind<{ names: string[] }, { moved: string[] }> = {
    parse: (raw) => raw as { names: string[] },
    preview: async ({ names }) => ({
      basis: names,
      shown: { summary: `Move ${names.length}`, items: names.map((n) => ({ id: n, label: `${n}\u001b[1A -> done/${n}` })), reversible: true },
    }),
    apply: async ({ names }, ctx) => ({ moved: (applied = names.filter((n) => !ctx.items || ctx.items.includes(n))) }),
  }
  const approvals = createApprovals({ kinds: { move: kind }, store: memoryStore() })
  const session = createAppSession({
    name: 'app',
    approvals,
    jobs: createJobRunner(),
    actions: {
      plan: {
        input: z.object({}).strict(),
        stop: 'none',
        takesMessages: false,
        async run(_i, ctx) {
          ctx.note('planned', 'good')
          await ctx.stage('move', { names: ['a.txt', 'b.txt'] })
          return { staged: true }
        },
      },
      boom: { input: z.object({}).strict(), stop: 'none', takesMessages: false, run: async () => { throw new Error('No key\u001b[2J set') } },
    },
  })
  return { host, input, output: () => text, session, applied: () => applied }
}

describe('runAppJob and reviewDecision', () => {
  it('prints progress, collects the decision, and applies only the items kept, on a yes', async () => {
    const t = setup()
    const { outcome, decisions } = await runAppJob(t.host, t.session.start('plan', {}))
    expect(outcome).toMatchObject({ status: 'done', result: { staged: true } })
    expect(t.output()).toContain('ok: planned')
    expect(decisions).toHaveLength(1)
    expect(formatDecision(decisions[0]!)).not.toContain('\u001b')
    const review = reviewDecision(t.host, t.session, decisions[0]!, { undoHint: 'To put them back: undo.' })
    await tick()
    t.input.write('2\n')
    await tick()
    t.input.write('y\n')
    expect(await review).toMatchObject({ status: 'done' })
    expect(t.applied()).toEqual(['a.txt'])
    expect(t.output()).toContain('Moved 1 file. To put them back: undo.')
  })

  it('declines without a terminal, and says a failure with its control characters removed', async () => {
    const t = setup({ nonInteractive: 'decline' })
    const { decisions } = await runAppJob(t.host, t.session.start('plan', {}))
    expect(await reviewDecision(t.host, t.session, decisions[0]!)).toMatchObject({ status: 'done', result: { declined: true } })
    expect(t.applied()).toEqual([])
    expect(t.output()).toContain('Declined; nothing was done.')
    const failed = await runAppJob(t.host, t.session.start('boom', {}))
    expect(failed.outcome.status).toBe('failed')
    expect(t.output()).toContain('Failed: No key')
    expect(t.output()).not.toContain('\u001b[2J')
  })

  it('words the result of a move, an undo and anything else', () => {
    expect(formatDecisionResult({ moved: ['a\\u{202e}b'], failed: [{ id: 'c', reason: 'gone' }] })).toEqual(['Moved 1 file.', '  not moved: c: gone'])
    expect(formatDecisionResult({ restored: [], conflicts: [{ id: 'x', reason: 'changed_since' }], refused: 'nope' })).toEqual(['Moved back 0 files.', '  left alone: x: changed since', 'Not undone: nope'])
    expect(formatDecisionResult(undefined)).toEqual(['Done.'])
  })
})

describe('fileSettingsStore', () => {
  it('keeps values over a restart, in an owner-only file, and removes a key written as undefined', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'settings-store-'))
    try {
      const path = join(dir, 'nested', 'settings.json')
      const store = fileSettingsStore(path)
      expect(await store.getSetting('spent')).toBeUndefined()
      await Promise.all([store.setSetting('spent', 1.5), store.setSetting('byType', { a: 1 }), store.setSetting('gone', true)])
      await store.setSetting('gone', undefined)
      const again = fileSettingsStore(path)
      expect(await again.getSetting('spent')).toBe(1.5)
      expect(await again.getSetting('byType')).toEqual({ a: 1 })
      expect(await again.getSetting('gone')).toBeUndefined()
      expect(await again.getSetting('toString')).toBeUndefined()
      expect((await stat(path)).mode & 0o777).toBe(0o600)
      expect((await readdirNames(join(dir, 'nested')))).toEqual(['settings.json'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('warns about a file that is not a JSON object, reads it as empty, and replaces it on the next write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'settings-store-'))
    try {
      const path = join(dir, 's.json')
      await writeFile(path, '[1,2')
      const warnings: string[] = []
      const store = fileSettingsStore(path, { warn: (m) => warnings.push(m) })
      expect(await store.getSetting('a')).toBeUndefined()
      expect(warnings).toHaveLength(1)
      await store.setSetting('a', 1)
      expect(JSON.parse(await readFile(path, 'utf-8'))).toEqual({ a: 1 })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

async function readdirNames(dir: string): Promise<string[]> {
  return (await import('node:fs/promises')).readdir(dir)
}

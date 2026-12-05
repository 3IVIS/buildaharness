import { describe, expect, it } from 'vitest'
import { parseCliArgs, parseModelCommand, parseProjectCommand, routeConsolidateCommand, routeMemoryCommand, runConfigCommand, runLayersCommand, type ConfigCommandPorts } from './command-handlers'

class UserError extends Error {}

function configPorts(over: Partial<ConfigCommandPorts> = {}) {
  const calls: string[] = []
  const ports: ConfigCommandPorts = {
    keys: ['model', 'apiKey'],
    isKey: (k) => k === 'model' || k === 'apiKey',
    pinnedBy: (k) => (k === 'apiKey' ? 'API_KEY' : undefined),
    listing: () => 'LISTING',
    parse: (k, raw) => { if (raw === 'bad') throw new UserError('cannot parse'); return raw },
    validateSet: (p) => { if (p.model === 'invalid') throw new UserError('not valid') },
    validateReset: async (k) => { if (k === 'model') throw new UserError('would not start') },
    save: async (p) => { calls.push(`save ${JSON.stringify(p)}`) },
    confirm: async () => true,
    reload: async () => { calls.push('reload') },
    describeError: (e) => (e instanceof UserError ? e.message : undefined),
    ...over,
  }
  return { ports, calls }
}

describe('config command', () => {
  it('lists, and shows usage', async () => {
    const { ports } = configPorts()
    expect(await runConfigCommand([], ports)).toEqual(['\nLISTING\n'])
    expect(await runConfigCommand(['x'], ports)).toEqual(['\nUsage: /config | /config set <key> <value> | /config reset [key]\n'])
  })
  it('sets a value, saves, reloads', async () => {
    const { ports, calls } = configPorts()
    expect(await runConfigCommand(['set', 'model', 'a', 'b'], ports)).toEqual(['\n✓ model updated (took effect immediately, no restart needed)\n'])
    expect(calls).toEqual(['save {"model":"a b"}', 'reload'])
  })
  it('refuses unknown, missing, pinned, unparsable and invalid', async () => {
    const { ports, calls } = configPorts()
    expect((await runConfigCommand(['set', 'zzz', '1'], ports))[0]).toContain('Unknown config key "zzz". Known keys: model, apiKey')
    expect((await runConfigCommand(['set', 'model'], ports))[0]).toContain('Usage: /config set model <value>')
    expect((await runConfigCommand(['set', 'apiKey', 'x'], ports))[0]).toContain('pinned by API_KEY')
    expect((await runConfigCommand(['set', 'model', 'bad'], ports))[0]).toBe('\n✗ cannot parse\n')
    expect((await runConfigCommand(['set', 'model', 'invalid'], ports))[0]).toBe('\n✗ not valid\n')
    expect(calls).toEqual([])
  })
  it('rethrows an error that is not the user\'s', async () => {
    const { ports } = configPorts({ parse: () => { throw new Error('boom') } })
    await expect(runConfigCommand(['set', 'model', 'x'], ports)).rejects.toThrow('boom')
  })
  it('resets after confirmation, and not when it would not start or was declined', async () => {
    const a = configPorts()
    expect(await runConfigCommand(['reset', 'apiKey'], a.ports)).toEqual(['\n✓ Reset apiKey to default\n'])
    expect(a.calls).toEqual(['save {}', 'reload'])
    const all = configPorts()
    await runConfigCommand(['reset'], all.ports)
    expect(all.calls[0]).toBe('save {}')
    expect((await runConfigCommand(['reset', 'model'], a.ports))[0]).toBe('\n✗ Not reset: would not start\n')
    const no = configPorts({ confirm: async () => false })
    expect(await runConfigCommand(['reset', 'apiKey'], no.ports)).toEqual(['\nCancelled — nothing was reset.\n'])
    expect(no.calls).toEqual([])
  })
})

describe('layers command', () => {
  const make = (pinned = false) => {
    const saved: unknown[] = []
    return {
      saved,
      ports: {
        choices: () => ({ a: true } as Record<string, boolean>),
        listing: (c: Record<string, boolean>) => `L ${JSON.stringify(c)}`,
        withChoice: (c: Record<string, boolean>, id: string, on: boolean | undefined) => { if (id === 'locked') throw new UserError('locked'); return { ...c, [id]: on as boolean } },
        save: async (p: unknown) => { saved.push(p) },
        reload: async () => {},
        isPinned: () => pinned,
        warnings: () => ['careful'],
        describeError: (e: unknown) => (e instanceof UserError ? e.message : undefined),
      },
    }
  }
  it('lists, switches, resets, and reports usage and errors', async () => {
    const m = make()
    expect(await runLayersCommand(['settings'], m.ports)).toEqual(['\nL {"a":true}\n'])
    expect(await runLayersCommand(['off', 'b'], m.ports)).toEqual(['\n✓ Layers updated (took effect immediately, no restart needed)\n', '⚠ careful\n'])
    expect(m.saved).toEqual([{ layers: { a: true, b: false } }])
    await runLayersCommand(['reset'], m.ports)
    expect(m.saved[1]).toEqual({ layers: {} })
    expect(await runLayersCommand(['on'], m.ports)).toEqual(['\nUsage: /layers on <id>\n'])
    expect(await runLayersCommand(['zz'], m.ports)).toEqual(['\nUsage: /layers settings | /layers on <id> | /layers off <id> | /layers reset [id]\n'])
    expect(await runLayersCommand(['on', 'locked'], m.ports)).toEqual(['\n✗ locked\n'])
    expect((await runLayersCommand(['on', 'b'], make(true).ports))[0]).toContain('is pinned by its AUDIT_* env flag')
  })
})

describe('memory routing', () => {
  it('routes each subcommand', () => {
    expect(routeMemoryCommand([])).toEqual({ kind: 'show' })
    expect(routeMemoryCommand(['export', 'f.json'])).toEqual({ kind: 'export', args: ['f.json'] })
    expect(routeMemoryCommand(['reject', '2'])).toEqual({ kind: 'pending', action: 'reject', args: ['2'] })
    expect(routeMemoryCommand(['forget', 'digests', 'x'])).toEqual({ kind: 'forget_digest', id: 'x' })
    expect(routeMemoryCommand(['forget', '3', 'erase'])).toEqual({ kind: 'forget', args: ['3', 'erase'] })
    expect(routeMemoryCommand(['history', 'events', 'k'])).toEqual({ kind: 'history_events', fact: 'k' })
    expect(routeMemoryCommand(['history'])).toEqual({ kind: 'history' })
    expect(routeMemoryCommand(['archive', 'restore'])).toEqual({ kind: 'archive_restore', selector: '' })
    expect(routeMemoryCommand(['archive', 'forget', '1'])).toEqual({ kind: 'archive_forget', selector: '1' })
    expect(routeMemoryCommand(['archive'])).toEqual({ kind: 'archive' })
    expect(routeMemoryCommand(['off'])).toEqual({ kind: 'toggle', on: false })
    expect(routeMemoryCommand(['undo', '4'])).toEqual({ kind: 'undo', selector: '4' })
    expect(routeMemoryCommand(['status'])).toEqual({ kind: 'status' })
    expect(routeMemoryCommand(['consolidate', 'accept', '1'])).toEqual({ kind: 'consolidate', args: ['accept', '1'] })
    expect(routeMemoryCommand(['whatever'])).toEqual({ kind: 'show' })
    expect(routeConsolidateCommand(['dismiss'])).toEqual({ kind: 'dismiss', selector: '' })
    expect(routeConsolidateCommand([])).toEqual({ kind: 'propose' })
  })
})

describe('model, project and argv', () => {
  it('parses them', () => {
    expect(parseModelCommand([], undefined, 'default')).toEqual({ kind: 'show', message: 'default' })
    expect(parseModelCommand(['a', 'b'], 'x', 'd')).toEqual({ kind: 'set', configArgs: ['set', 'model', 'a b'] })
    expect(parseProjectCommand([], undefined)).toEqual({ kind: 'show', message: '(none)' })
    expect(parseProjectCommand(['clear'], 'p').kind).toBe('clear')
    expect(parseProjectCommand(['my', 'app'], 'p')).toEqual({ kind: 'set', project: 'my app', message: 'Active project: my app' })
    expect(parseCliArgs(['-v'])).toEqual({ command: 'version' })
    expect(parseCliArgs(['help'])).toEqual({ command: 'help' })
    expect(parseCliArgs(['update', '--dry-run'])).toEqual({ command: 'update', dryRun: true })
    expect(parseCliArgs(['x'])).toEqual({ command: 'repl' })
  })
})

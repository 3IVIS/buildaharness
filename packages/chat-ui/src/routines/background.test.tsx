import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createRoutine, createRoutineFiles, type AssistantConfig, type MailInvoke } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient, type LockFiles } from '@buildaharness/runtime'
import { startRoutinesBackground, type BackgroundHost } from './background'
import { desktopRoutineMail } from './desktop-mail'
import { desktopRoutinesServices, routinesDir, type RoutinesKit } from './desktop-platform'
import { LoginItem } from './LoginItem'

function memoryFiles(): LockFiles {
  const files = new Map<string, string>()
  return {
    readTextFile: async (p) => files.get(p),
    writeTextFile: async (p, c) => { files.set(p, c) },
    createTextFile: async (p, c) => (files.has(p) ? false : (files.set(p, c), true)),
    rename: async (from, to) => { files.set(to, files.get(from)!); files.delete(from) },
    removeFile: async (p) => { files.delete(p) },
    mkdir: async () => {},
    readDir: async (dir) => [...files.keys()].filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map((p) => p.slice(dir.length + 1)),
  }
}

const config = { llmBackend: 'anthropic', model: 'm', enableWeb: false } as AssistantConfig

async function setUp(on: boolean) {
  const files = memoryFiles()
  const { store } = createRoutineFiles({ files, dir: routinesDir('/home/a') })
  await store.update('r1', () => createRoutine({ id: 'r1', name: 'Morning' }))
  if (on) await store.update('r1', (r) => r && { ...r, on, revision: r.revision + 1, steps: [{ id: 'tell', order: 0, title: 'Tell', type: 'notify', message: 'water the plants', inputs: [] }] })
  const mail = await desktopRoutineMail((async () => undefined) as unknown as MailInvoke, { getSetting: async () => undefined, setSetting: async () => {} })
  const kit = vi.fn(async (): Promise<RoutinesKit> => ({ files, home: '/home/a', llm: {} as ILLMClient, web: { search: vi.fn() }, mail, local: () => new InMemoryAdapter() }))
  let fire = () => {}
  const unlisten = vi.fn()
  const host: BackgroundHost = {
    files,
    home: '/home/a',
    kit,
    listen: async (onTick) => { fire = onTick; return unlisten },
    setActive: vi.fn(async () => {}),
    notify: vi.fn(async () => {}),
    onError: vi.fn(),
  }
  const stop = await startRoutinesBackground(config, host)
  return { host, kit, fire: () => fire(), stop, unlisten }
}

describe('Routines in the background of the desktop app', () => {
  it('connects nothing and lets the app close while no routine is on', async () => {
    const { host, kit, stop, unlisten } = await setUp(false)
    await waitFor(() => expect(host.setActive).toHaveBeenCalledWith(false))
    expect(kit).not.toHaveBeenCalled()
    stop()
    expect(unlisten).toHaveBeenCalled()
  })

  it('tells the person once when the routines cannot be run at all', async () => {
    const { host, kit, fire } = await setUp(true)
    await waitFor(() => expect(host.setActive).toHaveBeenCalledTimes(2))
    vi.mocked(host.setActive).mockRejectedValue(new Error('the folder cannot be read'))
    fire()
    await waitFor(() => expect(host.notify).toHaveBeenCalledWith('Routines could not run', 'the folder cannot be read'))
    fire()
    await waitFor(() => expect(host.onError).toHaveBeenCalledTimes(2))
    expect(vi.mocked(host.notify).mock.calls.filter(([title]) => title === 'Routines could not run')).toHaveLength(1)
    expect(kit).toHaveBeenCalledTimes(1)
  })

  it('keeps the app running and makes the connections once while a routine is on', async () => {
    const { host, kit, fire } = await setUp(true)
    await waitFor(() => expect(host.setActive).toHaveBeenCalledTimes(2))
    fire()
    await waitFor(() => expect(host.setActive).toHaveBeenCalledTimes(4))
    expect(host.setActive).toHaveBeenLastCalledWith(true)
    expect(kit).toHaveBeenCalledTimes(1)
    expect(host.onError).not.toHaveBeenCalled()
  })

  it('passes a routine step to the system notifications', async () => {
    const files = memoryFiles()
    const notify = vi.fn(async () => {})
    const { host } = await setUp(true)
    const kit = { ...(await host.kit()), files, notify }
    const services = desktopRoutinesServices(config, kit)
    await services.store.update('r2', () => createRoutine({ id: 'r2', name: 'Water' }))
    await services.store.update('r2', (r) => r && { ...r, revision: 1, steps: [{ id: 'tell', order: 0, title: 'Tell', type: 'notify', message: 'water the plants', inputs: [] }] })
    await services.runNow('r2', 'person')
    expect(notify).toHaveBeenCalledWith('water the plants', expect.any(String))
  })

  it('says so in a system notification when a routine is switched off after failing', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-03-02T00:00:00Z') })
    try {
      const files = memoryFiles()
      const notify = vi.fn(async () => {})
      const { host } = await setUp(false)
      // this model cannot answer, so every run fails
      const services = desktopRoutinesServices(config, { ...(await host.kit()), files, notify })
      await services.store.update('r2', () => ({ ...createRoutine({ id: 'r2', name: 'Digest' }), schedule: { rule: { kind: 'hours', every: 1 }, missed: 'run_once' }, steps: [{ id: 'ask', order: 0, title: 'Ask', type: 'ask_model', task: 'summarise', instructions: 'Say.', inputs: [] }] }))
      await services.setOn('r2', true)
      for (let hour = 1; hour <= 3; hour++) {
        expect(notify).not.toHaveBeenCalled()
        vi.setSystemTime(Date.parse('2026-03-02T00:00:00Z') + hour * 3_600_000)
        await services.runner().tick()
      }
      expect(notify).toHaveBeenCalledWith('Digest', 'This routine was switched off after 3 failed runs in a row.')
      const found = await services.store.get('r2')
      expect(found.status === 'ok' && found.value.on).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts at login only when the person ticks the box', async () => {
    const port = { get: vi.fn(async () => false), set: vi.fn(async () => {}) }
    render(<LoginItem port={port} />)
    const box = await screen.findByRole('checkbox')
    expect((box as HTMLInputElement).checked).toBe(false)
    expect(port.set).not.toHaveBeenCalled()
    fireEvent.click(box)
    await waitFor(() => expect(port.set).toHaveBeenCalledWith(true))
  })
})

describe('Delete all in the desktop app', () => {
  it('leaves no run record, stored flow or routine file behind', async () => {
    const files = memoryFiles()
    const paths = new Set<string>()
    const tracked: LockFiles = { ...files, writeTextFile: async (p, c) => { paths.add(p); await files.writeTextFile(p, c) }, createTextFile: async (p, c) => { paths.add(p); return files.createTextFile!(p, c) }, rename: async (from, to) => { paths.add(to); await files.rename!(from, to) } }
    const mail = await desktopRoutineMail((async () => undefined) as unknown as MailInvoke, { getSetting: async () => undefined, setSetting: async () => {} })
    const services = desktopRoutinesServices(config, { files: tracked, home: '/home/a', llm: {} as ILLMClient, web: { search: vi.fn() }, mail, local: () => new InMemoryAdapter() })
    await services.store.update('r1', () => ({ ...createRoutine({ id: 'r1', name: 'n' }), steps: [{ id: 't', order: 0, title: '', type: 'notify' as const, message: 'private words', inputs: [] }] }))
    await services.runNow('r1', 'person')
    await services.deleteAllData()
    const left = []
    for (const p of paths) if (((await files.readTextFile(p)) ?? '').includes('private words')) left.push(p)
    expect(left).toEqual([])
    expect((await services.store.list()).items).toEqual([])
  })
})

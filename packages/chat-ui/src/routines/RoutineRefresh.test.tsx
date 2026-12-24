import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRoutine, createRoutineFiles, type AssistantConfig, type MailInvoke, type Routine } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient, type LockFiles } from '@buildaharness/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRoutinesBackground } from './background'
import { desktopRoutineMail } from './desktop-mail'
import { desktopRoutinesServices, routinesDir, type RoutinesKit } from './desktop-platform'
import { RoutinesApp } from './RoutinesApp'

afterEach(cleanup)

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
const note: Routine = { ...createRoutine({ id: 'r1', name: 'Water' }), steps: [{ id: 'tell', order: 0, title: 'Tell', type: 'notify', message: 'water the plants', inputs: [] }] }

async function open() {
  const files = memoryFiles()
  const mail = await desktopRoutineMail((async () => undefined) as unknown as MailInvoke, { getSetting: async () => undefined, setSetting: async () => {} })
  const kit: RoutinesKit = { files, home: '/home/a', llm: {} as ILLMClient, web: { search: vi.fn() }, mail, local: () => new InMemoryAdapter() }
  const commandLine = createRoutineFiles({ files, dir: routinesDir('/home/a') })
  await commandLine.store.update('r1', () => note)
  render(<RoutinesApp desktop services={desktopRoutinesServices(config, kit)} />)
  await screen.findByRole('heading', { name: /Water/ })
  fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
  await screen.findByText(/No runs yet/)
  return { files, kit, commandLine }
}

/** A run written by someone else than the open screen. */
const ran = (commandLine: ReturnType<typeof createRoutineFiles>) =>
  commandLine.store.saveRun({ formatVersion: 1, id: 'run', routineId: 'r1', revision: 0, trigger: 'schedule', state: 'done', startedAt: Date.now(), steps: [{ stepId: 'tell', state: 'done', ms: 900 }] })

describe('the open routine screen keeps up', () => {
  it('reads again after a tick of the background runner', async () => {
    const { files, kit, commandLine } = await open()
    let tick = () => {}
    const stop = await startRoutinesBackground(config, { files, home: '/home/a', kit: async () => kit, listen: async (onTick) => { tick = onTick; return () => {} }, setActive: async () => {}, notify: async () => {} })
    await ran(commandLine)
    act(() => tick())
    await waitFor(() => expect(screen.queryByText(/No runs yet/)).toBeNull())
    expect(screen.getByText('Done')).toBeTruthy()
    expect(screen.getByText(/0\.9 s/)).toBeTruthy()
    stop()
  })

  it('reads again when the window gets the focus, after a change on the command line', async () => {
    const { commandLine } = await open()
    await ran(commandLine)
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(screen.queryByText(/No runs yet/)).toBeNull())
  })

  it('opens another routine at its steps, and offers the first step before a test', async () => {
    const { commandLine } = await open()
    await commandLine.store.update('r2', () => createRoutine({ id: 'r2', name: 'Empty' }))
    act(() => { window.dispatchEvent(new Event('focus')) })
    fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Empty' }))
    expect(screen.getByRole('button', { name: 'Steps' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Add first step' }).className).toBe('plan-primary')
    expect(screen.queryByRole('button', { name: 'Test (sends nothing)' })).toBeNull()
  })
})

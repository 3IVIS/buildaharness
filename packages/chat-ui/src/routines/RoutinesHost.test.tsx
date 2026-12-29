import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createRoutine, createRoutineFiles, type AssistantConfig, type MailInvoke } from '@buildaharness/aielia'
import { InMemoryAdapter, type ILLMClient, type LockFiles } from '@buildaharness/runtime'
import { NEW_APP_SCREENS } from '../app-screens'
import { desktopRoutineMail } from './desktop-mail'
import { routinesDir, type RoutinesKit } from './desktop-platform'
import RoutinesHost from './RoutinesHost'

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
const noSettings = { getSetting: async () => undefined, setSetting: async () => {} }

describe('Routines in the desktop app', () => {
  it('shows the routines the command line keeps in the same folder', async () => {
    const files = memoryFiles()
    const commandLine = createRoutineFiles({ files, dir: routinesDir('/home/a/') })
    await commandLine.store.update('r1', () => createRoutine({ id: 'r1', name: 'Made in a terminal' }))
    const kit: RoutinesKit = {
      files,
      home: '/home/a',
      llm: {} as ILLMClient,
      web: { search: vi.fn() },
      mail: await desktopRoutineMail((async () => undefined) as unknown as MailInvoke, noSettings),
      local: () => new InMemoryAdapter(),
    }
    render(<RoutinesHost config={config} onClose={() => {}} onSwitch={() => {}} kit={kit} />)
    await waitFor(() => expect(screen.getAllByText('Made in a terminal').length).toBeGreaterThan(0))
    expect(screen.getByText(/same routines as/)).toBeTruthy()
    expect(routinesDir('/home/a/')).toBe('/home/a/.buildaharness/personal-assistant/routines')
  })

  it('cannot send without a connected mail account', async () => {
    const mail = await desktopRoutineMail((async () => undefined) as unknown as MailInvoke, noSettings)
    expect(mail.canSend).toBe(false)
    expect(mail.mailRead).toBeUndefined()
  })

  it('is offered by the app, with read access to that folder only', () => {
    expect(NEW_APP_SCREENS.routines).toBeDefined()
    const capability = JSON.parse(readFileSync(join(__dirname, '../../../desktop/src-tauri/capabilities/routines.json'), 'utf8')) as { permissions: Array<{ identifier: string; allow: { path: string }[] }> }
    // changes go through the routines_* commands, which ask before a routine may send without asking
    expect(capability.permissions.map((p) => p.identifier)).toEqual(['fs:allow-exists', 'fs:allow-read-text-file', 'fs:allow-read-dir'])
    for (const p of capability.permissions) expect(p.allow.map((a) => a.path)).toEqual([routinesDir('$HOME'), `${routinesDir('$HOME')}/**`])
  })
})

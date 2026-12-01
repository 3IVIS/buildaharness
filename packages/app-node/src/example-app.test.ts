// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { startNotesApp } from '../examples/notes-app.js'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function start(env: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'notes-app-'))
  roots.push(root)
  const input = new PassThrough()
  const output = new PassThrough()
  let text = ''
  output.on('data', (c) => (text += String(c)))
  const done = startNotesApp({ root, input, output, env })
  const seen = async (part: string, times = 1): Promise<void> => {
    for (let i = 0; i < 200 && text.split(part).length <= times; i++) await new Promise((r) => setTimeout(r, 5))
    expect(text.split(part).length).toBeGreaterThan(times)
  }
  return { input, done, seen, text: () => text, notes: () => readFile(join(root, 'notes.txt'), 'utf8').catch(() => undefined) }
}

describe('example app', () => {
  it('writes a note only after a yes, and counts the notes as a job', async () => {
    const app = await start()
    app.input.write('buy milk\n')
    await app.seen('Approve? (y/N)')
    app.input.write('y\n')
    await app.seen('Done.')
    app.input.write('secret\n')
    await app.seen('Approve? (y/N)', 2)
    app.input.write('n\n')
    await app.seen('Declined; nothing was done.')
    app.input.write('/count\n/list\nexit\n')
    expect(await app.done).toBe(0)
    expect(await app.notes()).toBe('buy milk\n')
    expect(app.text()).toContain('ok: 1 notes')
  })

  it('writes nothing from piped input, where there is no real answer', async () => {
    const app = await start()
    app.input.end('buy milk\n')
    await app.done
    expect(await app.notes()).toBeUndefined()
  })

  it('writes nothing in non-interactive decline mode', async () => {
    const app = await start({ NOTES_NON_INTERACTIVE_APPROVAL: 'decline' })
    app.input.end('buy milk\ny\n')
    await app.done
    expect(await app.notes()).toBeUndefined()
  })
})

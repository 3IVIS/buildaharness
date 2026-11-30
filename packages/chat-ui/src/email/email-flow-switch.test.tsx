// The setting has to reach the mailbox the Email screen builds, not only be saved.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { resolveConfig, FixtureLocalSource, generateSyntheticMailbox } from '@buildaharness/aielia'

const created = vi.hoisted(() => ({ sample: [] as unknown[], local: [] as unknown[] }))
vi.mock('./desktop-platform', async (orig) => ({ ...(await orig<typeof import('./desktop-platform')>()), desktopEmailPlatform: async () => ({}) }))
vi.mock('./sample-mode', async (orig) => {
  const real = await orig<typeof import('./sample-mode')>()
  return { ...real, createSampleMailbox: (o?: Parameters<typeof real.createSampleMailbox>[0]) => { created.sample.push(o); return real.createSampleMailbox(o) } }
})
vi.mock('./local-mode', async (orig) => {
  const real = await orig<typeof import('./local-mode')>()
  return { ...real, createLocalMailbox: (o: Parameters<typeof real.createLocalMailbox>[0]) => { created.local.push(o); return real.createLocalMailbox(o) } }
})
afterEach(() => { cleanup(); created.sample.length = 0; created.local.length = 0 })

async function openLocalMail(mailCatchUpFlow: boolean) {
  const { default: EmailHost } = await import('./EmailHost')
  const config = resolveConfig({ llmBackend: 'anthropic', apiKey: 'k', mailCatchUpFlow }).config
  render(<EmailHost config={config} onClose={() => undefined} localKit={{ source: new FixtureLocalSource(generateSyntheticMailbox({ seed: 2 })) }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Use these accounts' }))
  await screen.findByText(/Apple Mail on this computer\./)
}

describe('Email host: the mail review trial setting', () => {
  it('reaches the sample mailbox and the mail on this computer when on', async () => {
    await openLocalMail(true)
    expect(created.sample[0]).toMatchObject({ catchUpFlow: true })
    expect(created.local[0]).toMatchObject({ catchUpFlow: true })
  })

  it('is left out when off', async () => {
    await openLocalMail(false)
    expect(created.sample[0]).toEqual({})
    expect(created.local[0]).not.toHaveProperty('catchUpFlow')
  })
})

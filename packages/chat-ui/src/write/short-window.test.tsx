import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryArticleStore, type PersonalAssistant } from '@buildaharness/aielia'
import type { ILLMClient } from '@buildaharness/runtime'
import { WriteApp } from './WriteApp'
import { dropDrafts } from '../shared-ui/drafts'
import { assembleWriteServices } from './write-services'

// On a short window (200% zoom, a phone on its side) the text and the conversation come first.

afterEach(() => { cleanup(); dropDrafts(); localStorage.clear(); vi.unstubAllGlobals() })

async function openAt(short: boolean): Promise<void> {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-height: 500px)' && short, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }))
  const llm = { callChatStructured: async () => ({ content: '{}' }) } as unknown as ILLMClient
  const s = await assembleWriteServices({ store: createMemoryArticleStore(), llm, buildAssistant: async () => ({ setModel: () => undefined }) as unknown as PersonalAssistant })
  await s.service.create('Note', '# Note\n\nOne sentence here.')
  render(<WriteApp services={s} />)
  const box = (await screen.findByLabelText('Article text')) as HTMLTextAreaElement
  await waitFor(() => expect(box.value).toContain('sentence'))
  box.setSelectionRange(10, 10)
  fireEvent.select(box)
  fireEvent.click(box)
  await screen.findByRole('tablist', { name: 'What to show about this text' })
}

describe('a short window', () => {
  it('starts the box under the text as its one line, which opens it', async () => {
    await openAt(true)
    expect(screen.queryByRole('textbox', { name: /comment/i })).toBeNull()
    const line = screen.getByRole('button', { name: /Sentence|Selected text/, expanded: false })
    await userEvent.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves the box open on a taller window', async () => {
    await openAt(false)
    expect(screen.getByRole('button', { name: /Sentence|Selected text/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('has rules that shrink the bars and the message boxes', () => {
    const rules = (file: string): string => readFileSync(resolve(__dirname, file), 'utf8').split('@media (max-height: 500px)').slice(1).join('')
    expect(rules('write.css')).toContain('.write__dock.is-collapsed .write__docktabsbar')
    expect(rules('write.css')).toContain('.write__compose textarea { height: 44px')
    expect(rules('../index.css')).toContain('textarea:placeholder-shown { max-height: 44px; }')
  })
})

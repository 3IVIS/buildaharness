// The Email page itself, started as the browser starts it: Back on the Connect screen is a step inside the page. Its own file, as the page
// draws itself once into #root and stays.
import { expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'

it('Back on the Connect screen returns to the mailbox', async () => {
  window.matchMedia ??= ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  document.body.innerHTML = '<div id="root"></div>'
  await act(async () => { await import('./email-main') })
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }, { timeout: 5000 }))
  await screen.findByRole('heading', { name: 'Your own mail needs the desktop app' })
  await waitFor(() => expect((window.history.state as { aieliaBack?: number } | null)?.aieliaBack).toBe(1), { timeout: 500 })
  await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 50)) })
  await screen.findByRole('button', { name: 'Connect' })
  expect(screen.queryByRole('heading', { name: 'Your own mail needs the desktop app' })).toBeNull()
})

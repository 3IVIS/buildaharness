import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resetBackLayers } from '../shared-ui/back-layers'
import { FirstRun } from './FirstRun'

const settle = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, 40)))
afterEach(async () => { cleanup(); await settle() })

it('goes back to the sample with the browser’s Back, without leaving the page', async () => {
  await settle()
  window.history.pushState({ page: 'here' }, '')
  resetBackLayers()
  const onBack = vi.fn()
  render(<FirstRun onSave={() => undefined} onBack={onBack} />)
  await settle()
  window.history.back()
  await settle()
  expect(onBack).toHaveBeenCalled()
  expect((window.history.state as { page: string }).page).toBe('here')
})

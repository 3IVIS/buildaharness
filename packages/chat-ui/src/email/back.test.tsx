import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetBackLayers } from '../shared-ui/back-layers'
import { SettingsSheet } from './SettingsSheet'

const settle = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, 30)))
beforeEach(async () => {
  await settle()
  window.history.pushState({ page: 'here' }, '')
  resetBackLayers()
})
afterEach(async () => { cleanup(); await settle() })

describe('Email and the browser Back button', () => {
  it('closes the settings sheet, as its close button does', async () => {
    const onClose = vi.fn()
    render(<SettingsSheet onClose={onClose}>fields</SettingsSheet>)
    await settle()
    window.history.back()
    await settle()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

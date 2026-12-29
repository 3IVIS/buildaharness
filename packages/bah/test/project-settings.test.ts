// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Project } from '@buildaharness/project'
import { withProjectSettings } from '../src/project-settings.js'

const design = {
  model: { backend_setting: 'backend', cap_setting: 'capUsd' },
  settings: { backend: { default: 'anthropic' }, capUsd: { default: 1 }, apiKey: { secret: true } },
}

describe('a project\'s saved settings', () => {
  it('start the app with the cap and provider the person set, and never set a secret', () => {
    const project = { design, settings: { limits: { spendCapUsd: 0.05 }, model: { backend: 'openai' }, values: { apiKey: 'sk-x' } } } as unknown as Project
    const made = withProjectSettings(project) as unknown as typeof design & { settings: { apiKey: { default?: string } } }
    expect(made.settings.capUsd.default).toBe(0.05)
    expect(made.settings.backend.default).toBe('openai')
    expect(made.settings.apiKey.default).toBeUndefined()
    expect(design.settings.capUsd.default).toBe(1)
  })

  it('leave a project without them alone', () => {
    expect(withProjectSettings({ design, settings: null } as unknown as Project)).toBe(design)
  })
})

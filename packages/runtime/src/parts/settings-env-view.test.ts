import { describe, expect, it } from 'vitest'
import { settingsEnvView } from './settings-env-view'

interface C { mode: 'a' | 'b'; token: string; limit: number; name: string }
const view = settingsEnvView<C>({
  mode: { type: 'enum', choices: ['a', 'b'], env: 'APP_MODE', buildEnv: 'VITE_APP_MODE', help: 'a or b' },
  token: { type: 'string', secret: true, env: 'APP_TOKEN' },
  limit: { type: 'positive', env: 'APP_LIMIT' },
  name: { type: 'string', choicesError: 'x', buildEnv: 'VITE_APP_NAME', buildEnvDisplayOnly: true },
})

describe('settingsEnvView', () => {
  it('lists secrets, variables per surface, choices and help from the table', () => {
    expect([...view.secretKeys]).toEqual(['token'])
    expect(view.envKeys).toEqual([{ key: 'mode', cli: 'APP_MODE', vite: 'VITE_APP_MODE' }, { key: 'token', cli: 'APP_TOKEN' }, { key: 'limit', cli: 'APP_LIMIT' }, { key: 'name', vite: 'VITE_APP_NAME', viteDisplayOnly: true }])
    expect(view.envVarFor('cli')).toEqual({ mode: 'APP_MODE', token: 'APP_TOKEN', limit: 'APP_LIMIT' })
    expect(view.envVarFor('vite')).toEqual({ mode: 'VITE_APP_MODE', name: 'VITE_APP_NAME' })
    expect(view.enumChoices).toEqual({ mode: ['a', 'b'] })
    expect(view.keyHelp).toEqual({ mode: 'a or b' })
  })
  it('reads one surface\'s environment and sends warnings to the sink', () => {
    const warnings: string[] = []
    expect(view.envOverridesFrom({ APP_MODE: 'b', VITE_APP_MODE: 'a', APP_LIMIT: '3' }, 'cli', (w) => warnings.push(w))).toEqual({ mode: 'b', limit: 3 })
    expect(view.envOverridesFrom({ VITE_APP_MODE: '' }, 'vite')).toEqual({})
    view.envOverridesFrom({ APP_MODE: 'zzz' }, 'cli', (w) => warnings.push(w))
    expect(warnings).toHaveLength(1)
  })
  it('reports a bad positive number', () => {
    expect(view.findInvalidNumeric({ mode: 'a', token: '', limit: Number.NaN, name: '' }, 'cli', ['limit'])).toHaveLength(1)
    expect(view.findInvalidNumeric({ mode: 'a', token: '', limit: 2, name: '' }, 'cli', ['limit'])).toEqual([])
  })
})

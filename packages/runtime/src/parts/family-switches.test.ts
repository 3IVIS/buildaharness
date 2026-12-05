import { createFamilySwitches } from './family-switches'

const FAMILIES = ['a', 'b', 'c'] as const
const make = (warn?: (m: string) => void) => createFamilySwitches({ families: FAMILIES, modeVar: 'X_MODE', onVar: 'X_ON', offVar: 'X_OFF', defaultMode: 'disabled', warn })

describe('createFamilySwitches', () => {
  it('has every family off by default and on with the mode enabled', () => {
    const f = make()
    expect([...f.resolveOff({})]).toEqual(['a', 'b', 'c'])
    expect(f.active('a', { X_MODE: 'enabled' })).toBe(true)
    expect(f.resolveMode({ X_MODE: ' Enabled ' })).toBe('enabled')
  })

  it('turns named families on, `all` turns every one on, and off wins', () => {
    const f = make()
    expect([...f.resolveOff({ X_ON: 'a, B' })]).toEqual(['c'])
    expect([...f.resolveOff({ X_ON: 'all' })]).toEqual([])
    expect([...f.resolveOff({ X_MODE: 'enabled', X_OFF: 'b' })]).toEqual(['b'])
    expect([...f.resolveOff({ X_ON: 'all', X_OFF: 'a' })]).toEqual(['a'])
    expect(f.offEnvValue({ X_MODE: 'enabled', X_OFF: 'b,a' })).toBe('b,a')
    expect(f.offEnvValue({ X_MODE: 'enabled' })).toBe('')
  })

  it('warns once per message for an unknown family or a bad mode, and carries on', () => {
    const seen: string[] = []
    const f = make((m) => seen.push(m))
    expect(f.resolveMode({ X_MODE: 'maybe' })).toBe('disabled')
    f.resolveMode({ X_MODE: 'maybe' })
    f.resolveOff({ X_ON: 'zzz' })
    f.resolveOff({ X_ON: 'zzz' })
    expect(seen).toEqual(['X_MODE="maybe" is not "enabled" or "disabled" — using the default (disabled).', 'X_ON names unknown family "zzz" — ignored (known: a, b, c).'])
    expect(f.isFamily('a')).toBe(true)
    expect(f.isFamily('z')).toBe(false)
  })
})

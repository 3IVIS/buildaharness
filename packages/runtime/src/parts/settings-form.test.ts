import { describe, it, expect, vi } from 'vitest'
import { initialSettingsForm, settingsFormReducer, positiveNumberOrUndefined, positiveIntegerOrUndefined, saveButtonLabel, sessionMessagesLine, timeoutView, submitSettingsForm, layerGroupViews } from './settings-form'

type C = { name: string; workspaceRoot?: string; layers?: Record<string, boolean>; limit?: number }

describe('settings form', () => {
  it('edits the copy, never the saved configuration', () => {
    const config: C = { name: 'a' }
    let s = initialSettingsForm(config)
    s = settingsFormReducer(s, { type: 'set', key: 'name', value: 'b' })
    expect(s.form.name).toBe('b')
    expect(config.name).toBe('a')
    s = settingsFormReducer(s, { type: 'layer', id: 'x', on: true, defaultOn: false })
    expect(s.form.layers).toEqual({ x: true })
    s = settingsFormReducer(s, { type: 'layer', id: 'x', on: false, defaultOn: false })
    expect(s.form.layers).toEqual({})
    s = settingsFormReducer(s, { type: 'picked', path: '/w' })
    expect(s).toMatchObject({ pickedWorkspace: '/w', form: { workspaceRoot: '/w' } })
    expect(settingsFormReducer(s, { type: 'error', error: 'e' }).error).toBe('e')
    expect(settingsFormReducer(s, { type: 'saving', saving: true }).saving).toBe(true)
  })
  it('reads number fields', () => {
    expect(positiveNumberOrUndefined('2.5')).toBe(2.5)
    expect(positiveNumberOrUndefined('')).toBeUndefined()
    expect(positiveNumberOrUndefined('0')).toBeUndefined()
    expect(positiveNumberOrUndefined('-1')).toBeUndefined()
    expect(positiveNumberOrUndefined('abc')).toBeUndefined()
    expect(positiveIntegerOrUndefined('3')).toBe(3)
    expect(positiveIntegerOrUndefined('2.5')).toBeUndefined()
    expect(positiveIntegerOrUndefined('')).toBeUndefined()
  })
  it('words the small labels', () => {
    expect(saveButtonLabel({ saving: true, busy: true })).toBe('Saving…')
    expect(saveButtonLabel({ saving: false, busy: true })).toBe('Save after reply')
    expect(saveButtonLabel({ saving: false, busy: false })).toBe('Save')
    expect(sessionMessagesLine(1)).toBe('1 message this session')
    expect(sessionMessagesLine(0)).toBe('0 messages this session')
    expect(timeoutView(undefined, 30000)).toEqual({ seconds: 30, isDefault: true })
    expect(timeoutView(5000, 30000)).toEqual({ seconds: 5, isDefault: false })
  })
  it('submits only a valid patch and always ends saving', async () => {
    const events: unknown[] = []
    const dispatch = (a: unknown): void => { events.push(a) }
    const save = vi.fn(async () => undefined)
    const base = { form: { name: 'b' } as C, config: { name: 'a' } as C, keys: ['name'] as (keyof C)[], touchesFields: [] as (keyof C)[], fallbackMessage: 'bad', save, dispatch }
    const onInvalid = vi.fn()
    await submitSettingsForm({ ...base, validate: () => 'nope', onInvalid })
    expect(save).not.toHaveBeenCalled()
    expect(onInvalid).toHaveBeenCalled()
    expect(events).toEqual([{ type: 'error', error: null }, { type: 'error', error: 'nope' }])
    events.length = 0
    await submitSettingsForm({ ...base, validate: () => null })
    expect(save).toHaveBeenCalledWith({ name: 'b' })
    expect(events).toEqual([{ type: 'error', error: null }, { type: 'saving', saving: true }, { type: 'saving', saving: false }])
    events.length = 0
    await expect(submitSettingsForm({ ...base, validate: () => null, save: async () => { throw new Error('x') } })).rejects.toThrow('x')
    expect(events.at(-1)).toEqual({ type: 'saving', saving: false })
  })
  it('draws the layer groups', () => {
    const layers = [
      { id: 'a', defaultOn: true, group: 'g1', summary: 's', cost: 'c', evidence: 'e', flag: 'F_A' },
      { id: 'b', defaultOn: false, group: 'g1', summary: 's', cost: 'c', evidence: 'e', caution: 'careful', flag: 'F_B' },
      { id: 'c', defaultOn: true, group: 'g2', summary: 's', cost: 'c', evidence: 'e', flag: 'F_C' },
      { id: 'hidden', defaultOn: true, group: 'g1', summary: 's', cost: 'c', evidence: 'e', flag: 'F_H' },
    ]
    const views = layerGroupViews({
      groups: [['g1', 'Group one'], ['g2', 'Group two']], layers, isToggleable: (l) => l.id !== 'hidden', choices: { b: true }, pins: new Set(['c']),
      unmet: (l) => (l.id === 'b' ? [{ id: 'a' }] : []), followers: (l) => (l.id === 'a' ? [{ id: 'x' }, { id: 'y' }] : []),
    })
    expect(views.map((v) => [v.title, v.on, v.total, v.needsAttention])).toEqual([['Group one', 2, 2, true], ['Group two', 1, 1, true]])
    const [a, b] = views[0]!.rows
    expect(a).toMatchObject({ id: 'a', checked: true, pinned: false, needs: null, controls: 'Also controls: x, y.', cost: 'Cost: c. Evidence: e.' })
    expect(b).toMatchObject({ checked: true, caution: 'careful', needs: 'Needs a, which is off, so this has no effect.', pinnedBy: 'F_B' })
    expect(views[1]!.rows[0]!.pinned).toBe(true)
  })
})

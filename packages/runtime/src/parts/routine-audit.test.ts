// Neutral examples (a greenhouse, not this app's routines) of the shared pieces moved out of the app.
import { describe, expect, it } from 'vitest'
import { applyOperations, onlyGivenValues, type OperationRules } from './operation-batch'
import { recurrenceFields, ruleFromFields, type RecurrenceRule } from './recurrence'
import { runTickLoop } from './scheduled-runs'
import { approvalCode } from './step-run'
import { lastMomentRefusal, type LastCheck } from './unattended-allowance'

describe('onlyGivenValues', () => {
  const rules: OperationRules<string, { id: string; sensor: string }> = { apply: (draft, op) => draft.set(op.id, op.sensor) }
  const run = (sensor: string) =>
    applyOperations([], [{ id: 'bed', sensor }], onlyGivenValues(rules, { said: 'Watch probe-North please', known: ['probe-old'], values: (op) => [{ what: 'sensor', value: op.sensor }] }))

  it('lets through what the person wrote or what is already there', () => {
    expect(run('Probe-north').ok).toBe(true)
    expect(run('probe-old').ok).toBe(true)
  })

  it('refuses a value nobody gave', () => {
    expect(run('probe-south')).toMatchObject({ ok: false, reasons: [{ reason: expect.stringContaining('did not give the sensor probe-south') }] })
  })
})

describe('lastMomentRefusal', () => {
  const check = (over: Partial<LastCheck> = {}): LastCheck => ({
    held: async () => true,
    current: async () => ({ revision: 2, allowed: ['vent'] }),
    revision: 2,
    allowedAtStart: ['vent'],
    approved: false,
    ...over,
  })

  it('allows an unchanged, held run', async () => {
    expect(await lastMomentRefusal(check())).toBeUndefined()
  })

  it('refuses a lost lock, an edit and a withdrawn standing yes', async () => {
    expect(await lastMomentRefusal(check({ held: async () => false }))).toBe('taken_over')
    expect(await lastMomentRefusal(check({ revision: 1 }))).toBe('changed')
    expect(await lastMomentRefusal(check({ allowedAtStart: ['vent', 'pump'] }))).toBe('withdrawn')
    expect(await lastMomentRefusal(check({ allowedAtStart: ['vent', 'pump'], approved: true }))).toBeUndefined()
  })
})

describe('runTickLoop', () => {
  it('goes on after a failed tick and stops when aborted', async () => {
    const stop = new AbortController()
    const seen: unknown[] = []
    let n = 0
    await runTickLoop(async () => { if (++n === 1) throw new Error('dry'); return n }, {
      signal: stop.signal,
      everyMs: 1,
      onError: (e) => seen.push((e as Error).message),
      onResult: (r) => { seen.push(r); if (r === 3) stop.abort() },
    })
    expect(seen).toEqual(['dry', 2, 3])
  })

  it('does not tick once aborted', async () => {
    let n = 0
    await runTickLoop(async () => n++, { signal: AbortSignal.abort(), onResult: () => {}, onError: () => {} })
    expect(n).toBe(0)
  })
})

describe('approvalCode', () => {
  it('follows the fingerprint', () => {
    expect(approvalCode({ fingerprint: 'abcdef0123456789' })).toBe('abcdef0123')
    expect(approvalCode({ fingerprint: 'abcdef0124456789' })).not.toBe('abcdef0123')
  })
})

describe('recurrence fields', () => {
  it('turn a rule into form text and back', () => {
    const rule: RecurrenceRule = { kind: 'weekly', weekday: 6, time: '07:30', zone: 'Europe/Berlin' }
    expect(ruleFromFields(recurrenceFields(rule, 'UTC'))).toEqual(rule)
    expect(ruleFromFields({ ...recurrenceFields({ kind: 'manual' }, 'UTC'), kind: 'daily' })).toEqual({ kind: 'daily', time: '09:00', zone: 'UTC' })
  })
})

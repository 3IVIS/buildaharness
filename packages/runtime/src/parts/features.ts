/**
 * Features of an app: switches, modes and budgets a person or an operator can change, with a default, what each needs and a caution.
 * The value of a feature is, in this order: the operator's environment variable (pinned), the user's saved choice (user), the default.
 * No I/O of its own: the environment is passed in, and choices are kept through the app's SettingsStore.
 *
 * Never throws for a refusal: `set` and `reset` return `{ ok: false, reason }`. A store that fails throws its own error.
 */
import type { SettingsStore } from './settings-store'

export type FeatureKind = 'switch' | 'mode' | 'budget'
export type FeatureValue = boolean | string | number
export type FeatureSource = 'pinned' | 'user' | 'default'

export interface FeatureDef {
  id: string
  description: string
  kind: FeatureKind
  /** A switch is off unless this is true. A mode and a budget need one. */
  default?: FeatureValue
  /** A mode's words. */
  choices?: readonly string[]
  /** A budget's limits, both included; either may be left out (no lower or no upper limit). */
  min?: number
  max?: number
  /** A budget: `min` itself is not allowed (with min 0, any positive number). */
  minExclusive?: boolean
  /** A budget: whole numbers only. */
  integer?: boolean
  /** user: the person using the app may change it. operator: only the environment variable can. */
  who: 'user' | 'operator'
  /** Switches that must be on before this one may differ from its default. */
  requires?: readonly string[]
  caution?: string
  /** Always at its default: nothing changes it. */
  locked?: boolean
  /** The variable that pins it. */
  env?: string
  /**
   * What a requirement that is off does. Default: the feature reads as its default (and cannot be changed). `requiresWarn`: it keeps its
   * value and the state says it does nothing while the requirement is off (Aielia's reasoning layers), and it can still be changed.
   */
  requiresWarn?: boolean
  /**
   * A switch whose pin is neither on nor off: by default it is held off (fail closed). `default`: it reads as its default, with the reason
   * (an app whose long-standing rule is "a typo falls back to the default with a warning").
   */
  badPin?: 'off' | 'default'
  /** A feature with no switch of its own: its value, source and default are those of this switch. */
  follows?: string
}

export interface FeatureState {
  id: string
  value: FeatureValue
  source: FeatureSource
  locked: boolean
  /** Why the value is not what was asked for: a requirement that is off, a pin that could not be read, a lock. */
  reason?: string
}

/** One row of a settings screen: the state, what the feature is, and whether and why the person can change it now. */
export interface FeatureRow extends FeatureState {
  description: string
  kind: FeatureKind
  default: FeatureValue
  choices?: readonly string[]
  min?: number
  max?: number
  minExclusive?: boolean
  who: 'user' | 'operator'
  requires: readonly string[]
  caution?: string
  env?: string
  changeable: boolean
  /** Why it cannot be changed now (when `changeable` is false). */
  why?: string
}

export type FeatureChange = { ok: true; state: FeatureState; notes: string[] } | { ok: false; reason: string }
export type FeatureReset = { ok: true; cleared: string[] } | { ok: false; reason: string }

export interface Features {
  /** Every feature's state, in the order of the definitions. */
  states(): Promise<FeatureState[]>
  /** One line per switched-on feature of `requiresWarn` that does nothing because a switch it needs is off. */
  warnings(): Promise<string[]>
  get(id: string): Promise<FeatureState>
  on(id: string): Promise<boolean>
  mode(id: string): Promise<string>
  budget(id: string): Promise<number>
  /** Rows for a settings screen. */
  settings(): Promise<FeatureRow[]>
  /** Saves a choice. A string is read as the command line types it ("on", "gated", "12"). */
  set(id: string, value: FeatureValue): Promise<FeatureChange>
  /** Removes the user's choice of one feature, or of all. */
  reset(id?: string): Promise<FeatureReset>
}

const ON = ['1', 'true', 'on', 'yes']
const OFF = ['0', 'false', 'off', 'no']

const defaultOf = (def: FeatureDef): FeatureValue => (def.default !== undefined ? def.default : def.kind === 'switch' ? false : (def.choices?.[0] ?? def.min ?? 0))

/** The value a typed-in word means for the feature, or why it does not. */
export function parseFeatureValue(def: FeatureDef, raw: string): { ok: true; value: FeatureValue } | { ok: false; reason: string } {
  const word = raw.trim()
  if (def.kind === 'switch') {
    if (ON.includes(word.toLowerCase())) return { ok: true, value: true }
    if (OFF.includes(word.toLowerCase())) return { ok: true, value: false }
    return { ok: false, reason: `"${def.id}" is a switch: say on or off, not ${JSON.stringify(raw)}.` }
  }
  if (def.kind === 'mode') {
    if (def.choices?.includes(word)) return { ok: true, value: word }
    return { ok: false, reason: `"${def.id}" is one of ${(def.choices ?? []).map((c) => `"${c}"`).join(', ')}, not ${JSON.stringify(raw)}.` }
  }
  const n = Number(word)
  if (word === '' || !Number.isFinite(n)) return { ok: false, reason: `"${def.id}" is a number, not ${JSON.stringify(raw)}.` }
  return checkBudget(def, n)
}

/** The limits of a budget in words: "between 1 and 5" when both are given and included, else what is open. */
function budgetRange(def: FeatureDef): string {
  const { min, max } = def
  if (min !== undefined && max !== undefined) return def.minExclusive ? `above ${min} and at most ${max}` : `between ${min} and ${max}`
  if (min !== undefined) return def.minExclusive ? `above ${min}` : `at least ${min}`
  return `at most ${max}`
}

function checkBudget(def: FeatureDef, n: number): { ok: true; value: number } | { ok: false; reason: string } {
  if (def.integer && !Number.isInteger(n)) return { ok: false, reason: `"${def.id}" is a whole number, not ${n}.` }
  const low = def.min !== undefined && (def.minExclusive ? n <= def.min : n < def.min)
  if (low || (def.max !== undefined && n > def.max)) return { ok: false, reason: `"${def.id}" is ${budgetRange(def)}, not ${n}.` }
  return { ok: true, value: n }
}

/** The value if it is a valid one for the feature (a stored value is never coerced), else undefined. */
function validValue(def: FeatureDef, value: unknown): FeatureValue | undefined {
  if (def.kind === 'switch') return typeof value === 'boolean' ? value : undefined
  if (def.kind === 'mode') return typeof value === 'string' && def.choices?.includes(value) ? value : undefined
  return typeof value === 'number' && checkBudget(def, value).ok ? value : undefined
}

const isEngaged = (def: FeatureDef, value: FeatureValue): boolean => value !== defaultOf(def)

/** What the operator's variable says: undefined when it is not set (an empty one counts as not set). */
function readPin(def: FeatureDef, env: Readonly<Record<string, string | undefined>>): { value?: FeatureValue; reason?: string } | undefined {
  const raw = def.env ? env[def.env] : undefined
  if (raw === undefined || raw === '') return undefined
  const parsed = parseFeatureValue(def, raw)
  if (parsed.ok) return { value: parsed.value }
  // Fail closed: a switch whose pin is not clearly on is off. A mode or budget with a pin that cannot be read is left to the rest.
  if (def.kind === 'switch' && def.badPin === 'default') return { reason: `${def.env}=${JSON.stringify(raw)} is not on or off; the default is used.` }
  if (def.kind === 'switch') return { value: false, reason: `${def.env}=${JSON.stringify(raw)} is not on or off; the switch is held off.` }
  return { reason: `${def.env}=${JSON.stringify(raw)} is ignored: ${parsed.reason}` }
}

function assertDefs(defs: readonly FeatureDef[]): void {
  const seen = new Set<string>()
  for (const d of defs) {
    if (seen.has(d.id)) throw new Error(`The feature "${d.id}" is defined twice.`)
    seen.add(d.id)
  }
  for (const d of defs) {
    for (const r of d.requires ?? []) {
      if (!seen.has(r)) throw new Error(`The feature "${d.id}" requires "${r}", which is not a feature.`)
    }
    if (d.follows !== undefined) {
      const leader = defs.find((x) => x.id === d.follows)
      if (!leader) throw new Error(`The feature "${d.id}" follows "${d.follows}", which is not a feature.`)
      if (leader.follows !== undefined) throw new Error(`The feature "${d.id}" follows "${d.follows}", which follows another one itself.`)
    }
  }
  const state = new Map<string, 1 | 2>()
  const walk = (id: string, trail: string[]): void => {
    if (state.get(id) === 2) return
    if (state.get(id) === 1) throw new Error(`The features require each other in a circle: ${[...trail.slice(trail.indexOf(id)), id].join(' -> ')}.`)
    state.set(id, 1)
    for (const r of defs.find((d) => d.id === id)!.requires ?? []) walk(r, [...trail, id])
    state.set(id, 2)
  }
  for (const d of defs) walk(d.id, [])
}

/**
 * The state of every feature: pinned (operator variable) > user (saved choice, only for a feature the user may change) > default.
 * A locked feature always has its default. A feature that differs from its default while a switch it requires is off reads as its
 * default, with the reason. Pure; `persisted` is what the store holds, read as untrusted.
 */
export function resolveFeatures(defs: readonly FeatureDef[], persisted: unknown, env: Readonly<Record<string, string | undefined>> = {}): FeatureState[] {
  assertDefs(defs)
  const saved: Record<string, unknown> = typeof persisted === 'object' && persisted !== null && !Array.isArray(persisted) ? (persisted as Record<string, unknown>) : {}
  const byId = new Map(defs.map((d) => [d.id, d]))
  const done = new Map<string, FeatureState>()
  const resolve = (def: FeatureDef): FeatureState => {
    const known = done.get(def.id)
    if (known) return known
    const fallback = defaultOf(def)
    let state: FeatureState
    if (def.follows !== undefined) {
      const lead = resolve(byId.get(def.follows)!)
      state = { id: def.id, value: lead.value, source: lead.source, locked: false }
    } else if (def.locked) {
      state = { id: def.id, value: fallback, source: 'default', locked: true, reason: 'Locked: it cannot be changed.' }
    } else {
      const pin = readPin(def, env)
      const own = Object.hasOwn(saved, def.id) && def.who === 'user' ? validValue(def, saved[def.id]) : undefined
      if (pin?.value !== undefined) state = { id: def.id, value: pin.value, source: 'pinned', locked: false, ...(pin.reason ? { reason: pin.reason } : {}) }
      else if (own !== undefined) state = { id: def.id, value: own, source: 'user', locked: false, ...(pin?.reason ? { reason: pin.reason } : {}) }
      else state = { id: def.id, value: fallback, source: 'default', locked: false, ...(pin?.reason ? { reason: pin.reason } : {}) }
      const off = (def.requires ?? []).filter((r) => resolve(byId.get(r)!).value !== true)
      if (off.length && def.requiresWarn) {
        if (state.value === true) state = { ...state, reason: warning(def.id, off) }
      } else if (off.length && isEngaged(def, state.value)) {
        state = { id: def.id, value: fallback, source: 'default', locked: false, reason: `Needs ${off.map((r) => `"${r}"`).join(' and ')}, which ${off.length === 1 ? 'is' : 'are'} off.` }
      }
    }
    done.set(def.id, state)
    return state
  }
  return defs.map(resolve)
}

const warning = (id: string, off: readonly string[]): string => `"${id}" is on but does nothing while ${off.map((r) => `"${r}"`).join(' and ')} ${off.length === 1 ? 'is' : 'are'} off.`

const stateOf = (states: readonly FeatureState[], id: string): FeatureState => {
  const s = states.find((x) => x.id === id)
  if (!s) throw new Error(`"${id}" is not a feature.`)
  return s
}

/** The value of a switch in resolved states. Throws for an id that is not a feature, or not a switch. */
export function featureOn(states: readonly FeatureState[], id: string): boolean {
  const { value } = stateOf(states, id)
  if (typeof value !== 'boolean') throw new Error(`"${id}" is not a switch.`)
  return value
}

export function featureMode(states: readonly FeatureState[], id: string): string {
  const { value } = stateOf(states, id)
  if (typeof value !== 'string') throw new Error(`"${id}" is not a mode.`)
  return value
}

export function featureBudget(states: readonly FeatureState[], id: string): number {
  const { value } = stateOf(states, id)
  if (typeof value !== 'number') throw new Error(`"${id}" is not a budget.`)
  return value
}

export interface FeaturesOptions {
  defs: readonly FeatureDef[]
  /** The app's settings store: the user's choices are kept under `key`. */
  store: SettingsStore
  /** The operator's environment; empty when absent. */
  env?: Readonly<Record<string, string | undefined>>
  /** Default `features`. */
  key?: string
}

export function createFeatures(options: FeaturesOptions): Features {
  const { defs, store } = options
  const key = options.key ?? 'features'
  const env = options.env ?? {}
  assertDefs(defs)
  const byId = new Map(defs.map((d) => [d.id, d]))

  const load = async (): Promise<Record<string, unknown>> => {
    const value = await store.getSetting(key)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {}
  }
  const states = async (): Promise<FeatureState[]> => resolveFeatures(defs, await load(), env)
  const unknown = (id: string): string => `"${id}" is not a feature. Features: ${defs.map((d) => d.id).join(', ')}.`

  /** Why the person cannot change it now, if so. */
  const whyNot = (def: FeatureDef, all: readonly FeatureState[]): string | undefined => {
    if (def.follows !== undefined) return `"${def.id}" has no switch of its own; it follows "${def.follows}".`
    if (def.locked) return `"${def.id}" is locked: it cannot be changed.`
    if (def.env && readPin(def, env)?.value !== undefined) return `"${def.id}" is pinned by ${def.env}. Change or remove that variable to change it.`
    if (def.who === 'operator') return `Only the operator can change "${def.id}"${def.env ? `: set ${def.env}` : ''}.`
    const off = def.requiresWarn ? [] : (def.requires ?? []).filter((r) => featureOn(all, r) !== true)
    if (off.length) return `"${def.id}" needs ${off.map((r) => `"${r}"`).join(' and ')} on first.`
    return undefined
  }

  const defaultFor = (def: FeatureDef): FeatureValue => defaultOf(def.follows !== undefined ? byId.get(def.follows)! : def)
  const get = async (id: string): Promise<FeatureState> => stateOf(await states(), id)

  return {
    states,
    async warnings() {
      const all = await states()
      return defs.flatMap((d) => (d.requiresWarn ? [stateOf(all, d.id)] : [])).flatMap((s) => (s.reason ? [s.reason] : []))
    },
    get,
    on: async (id) => featureOn(await states(), id),
    mode: async (id) => featureMode(await states(), id),
    budget: async (id) => featureBudget(await states(), id),

    async settings() {
      const all = await states()
      return defs.map((def): FeatureRow => {
        const state = stateOf(all, def.id)
        const why = whyNot(def, all)
        return {
          ...state,
          description: def.description,
          kind: def.kind,
          default: defaultFor(def),
          ...(def.choices ? { choices: def.choices } : {}),
          ...(def.min !== undefined ? { min: def.min } : {}),
          ...(def.max !== undefined ? { max: def.max } : {}),
          ...(def.minExclusive ? { minExclusive: true } : {}),
          who: def.who,
          requires: def.requires ?? [],
          ...(def.caution ? { caution: def.caution } : {}),
          ...(def.env ? { env: def.env } : {}),
          changeable: why === undefined,
          ...(why ? { why } : {}),
        }
      })
    },

    async set(id, value) {
      const def = byId.get(id)
      if (!def) return { ok: false, reason: unknown(id) }
      const before = await load()
      const all = resolveFeatures(defs, before, env)
      const blocked = whyNot(def, all)
      if (blocked) return { ok: false, reason: blocked }
      let typed: FeatureValue
      if (typeof value === 'string') {
        const parsed = parseFeatureValue(def, value)
        if (!parsed.ok) return { ok: false, reason: parsed.reason }
        typed = parsed.value
      } else {
        const valid = validValue(def, value)
        if (valid === undefined) return { ok: false, reason: `${JSON.stringify(value)} is not a valid value for "${id}".` }
        typed = valid
      }
      await store.setSetting(key, { ...before, [id]: typed })
      const after = resolveFeatures(defs, { ...before, [id]: typed }, env)
      const notes = defs
        .filter((d) => d.id !== id && !d.requiresWarn && (d.requires ?? []).includes(id))
        .filter((d) => stateOf(all, d.id).value !== stateOf(after, d.id).value && stateOf(after, d.id).reason)
        .map((d) => `"${d.id}" now reads as off: it needs "${id}".`)
      return { ok: true, state: stateOf(after, id), notes }
    },

    async reset(id) {
      if (id !== undefined && !byId.has(id)) return { ok: false, reason: unknown(id) }
      const before = await load()
      const next = { ...before }
      const cleared = (id === undefined ? defs.map((d) => d.id) : [id]).filter((x) => Object.hasOwn(next, x))
      for (const x of cleared) delete next[x]
      if (cleared.length || id === undefined) await store.setSetting(key, id === undefined ? Object.fromEntries(Object.entries(next).filter(([k]) => !byId.has(k))) : next)
      return { ok: true, cleared }
    },
  }
}

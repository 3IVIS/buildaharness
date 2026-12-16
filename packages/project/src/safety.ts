// Safety levels: three presets, written as data, that set the defaults a design already has the places for. Nothing here is a new
// mechanism: a level only moves values the design file expresses (the spending cap's default, the switches that let a single change
// be applied without asking, the delay before an approved message goes, the ceiling on a bulk change). Pure: no node:* and no DOM
// imports. No words are matched anywhere: every place a level changes is found by its structure in the design.

import type { ProjectSettingsType } from './manifest.js'

export const SAFETY_LEVEL_IDS = ['ask_first', 'ask_big', 'ask_risky'] as const
export type SafetyLevel = (typeof SAFETY_LEVEL_IDS)[number]

/** The level a new project has (owner decision 8, plan 5.4). */
export const DEFAULT_SAFETY_LEVEL: SafetyLevel = 'ask_big'

export interface SafetyPreset {
  id: SafetyLevel
  /** What the public sees: named by what happens. */
  label: string
  /** One plain sentence for the public. */
  summary: string
  /** The spending cap's default, in dollars. `at_most`: no higher than the design's own (and this when it has none). `fallback`: the design's own, and this when it has none. `at_least`: no lower than this. */
  spend: { rule: 'at_most' | 'fallback' | 'at_least'; usd: number }
  /** What happens to the switches that let a single change be applied without asking. `off`: switched off in the project's settings. `default`: as the design was made (a value a person set is removed). `on`: switched on in the project's settings, only where a person may switch them and everything they need is on already. */
  applyWithoutAsking: 'off' | 'default' | 'on'
  /** Seconds an approved message is held before it goes: at least this (a design's own longer delay stays). */
  mailSendDelaySecondsAtLeast: number
  /** Most messages one request may change: at most this. `null`: as the design has it. */
  mailBulkCeilingAtMost: number | null
  /** An explicit opt-in: never chosen for a person who did not pick it, and shown with `risks`. */
  optIn: boolean
  /** What a person gives up, in plain words. Empty for the two safer levels. */
  risks: readonly string[]
}

export const SAFETY_LEVELS: Readonly<Record<SafetyLevel, SafetyPreset>> = Object.freeze({
  ask_first: {
    id: 'ask_first',
    label: 'Ask me first',
    summary: 'The app asks before it changes anything, holds anything it sends for a short moment, handles only a few things at once, and stops early if it is spending money.',
    spend: { rule: 'at_most', usd: 0.25 },
    applyWithoutAsking: 'off',
    mailSendDelaySecondsAtLeast: 30,
    mailBulkCeilingAtMost: 20,
    optIn: false,
    risks: [],
  },
  ask_big: {
    id: 'ask_big',
    label: 'Ask for big things',
    summary: 'The app asks before anything big or hard to undo, and stops when it has spent the amount you set. This is the standard way to use an app.',
    spend: { rule: 'fallback', usd: 1 },
    applyWithoutAsking: 'default',
    mailSendDelaySecondsAtLeast: 0,
    mailBulkCeilingAtMost: null,
    optIn: false,
    risks: [],
  },
  ask_risky: {
    id: 'ask_risky',
    label: "Ask only when it's risky",
    summary: 'The app does small, easy-to-undo things on its own and asks only when something could cause real trouble. You turn this on yourself.',
    spend: { rule: 'at_least', usd: 2 },
    applyWithoutAsking: 'on',
    mailSendDelaySecondsAtLeast: 0,
    mailBulkCeilingAtMost: null,
    optIn: true,
    risks: [
      'Small changes happen without asking you first. Each one is still written down and can be put back, but you will only see it afterwards.',
      'The app may spend more before it stops: its spending limit starts at $2 or more instead of lower.',
      'A mistake the app makes in one small step can be repeated many times before you notice.',
      'Big or hard-to-undo things (sending messages, deleting, running commands) still ask you, but the level does not make that check stricter.',
    ],
  },
})

export function isSafetyLevel(value: unknown): value is SafetyLevel {
  return typeof value === 'string' && (SAFETY_LEVEL_IDS as readonly string[]).includes(value)
}

/** Plain-language text for a level, for the public: no jargon, no setting names. */
export function describeSafetyLevel(level: SafetyLevel): { label: string; summary: string; details: string[]; optIn: boolean; risks: string[] } {
  const p = SAFETY_LEVELS[level]
  const details: string[] = []
  if (level === 'ask_first') {
    details.push('Anything that changes something waits for your yes.')
    details.push(`Money: the app stops once it has spent about $${p.spend.usd.toFixed(2)} (less if the app already stops sooner).`)
    details.push(`Messages the app sends wait at least ${p.mailSendDelaySecondsAtLeast} seconds so you can still stop them, and it changes at most ${p.mailBulkCeilingAtMost} at a time.`)
  } else if (level === 'ask_big') {
    details.push('Big things and anything hard to undo wait for your yes.')
    details.push(`Money: the app stops at the amount you set; if you set none, it stops at $${p.spend.usd.toFixed(2)}.`)
    details.push('Everything else is exactly as the app was made.')
  } else {
    details.push('Small changes that can be put back happen at once, and are written down.')
    details.push(`Money: the app stops at the amount you set, and never below $${p.spend.usd.toFixed(2)} to begin with.`)
    details.push('Anything big or hard to undo still waits for your yes.')
  }
  return { label: p.label, summary: p.summary, details, optIn: p.optIn, risks: [...p.risks] }
}

// ---------------------------------------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

export interface SafetyChange {
  /** Where in the design file, as a dotted path. */
  path: string
  before: unknown
  after: unknown
  /** A plain sentence for the person. */
  text: string
}

export interface SafetyPlan {
  design: Json
  /** The project's settings (settings.json) with the level's switch values. Has no `features` when there are none. */
  settings: ProjectSettingsType
  changes: SafetyChange[]
}

function walk(node: unknown, path: string, visit: (obj: Json, path: string) => void): void {
  if (Array.isArray(node)) node.forEach((child, i) => walk(child, `${path}[${i}]`, visit))
  else if (isObject(node)) {
    visit(node, path)
    for (const [k, child] of Object.entries(node)) walk(child, path ? `${path}.${k}` : k, visit)
  }
}

/**
 * The design with the level's defaults applied, and what changed. Never changes its argument. A design that has none of the places a
 * level moves (no model, no features that apply without asking, no mail) comes back unchanged. The two safer levels only ever move a
 * value toward safer; `ask_risky` is the one that may move toward fewer questions and a higher spending default.
 */
export function planSafetyLevel(design: unknown, level: SafetyLevel, settingsIn?: ProjectSettingsType | null): SafetyPlan {
  const preset = SAFETY_LEVELS[level]
  const out = JSON.parse(JSON.stringify(design)) as Json
  const changes: SafetyChange[] = []
  const set = (obj: Json, key: string, path: string, after: unknown, text: string) => {
    const before = obj[key]
    if (before === after) return
    obj[key] = after
    changes.push({ path, before, after, text })
  }

  // 1. The spending cap's default: the setting `model.cap_setting` names.
  const model = isObject(out.model) ? out.model : null
  const settings = isObject(out.settings) ? out.settings : null
  const capName = typeof model?.cap_setting === 'string' ? model.cap_setting : null
  const cap = capName && settings && isObject(settings[capName]) ? (settings[capName] as Json) : null
  if (cap && capName) {
    const existing = typeof cap.default === 'number' ? cap.default : null
    const { rule, usd } = preset.spend
    let target: number
    if (rule === 'at_most') target = existing === null ? usd : Math.min(existing, usd)
    else if (rule === 'fallback') target = existing === null ? usd : existing
    else target = existing === null ? usd : Math.max(existing, usd)
    if (target !== existing) {
      const wasOptional = model?.cap === 'optional'
      set(cap, 'default', `settings.${capName}.default`, target, existing === null ? `The app stops spending at $${target}.` : `The spending limit starts at $${target} instead of $${existing}.`)
      // A limit that now always exists is a required one.
      if (wasOptional && model) delete model.cap
    }
  }

  // 2. The switches that let a single change be applied without asking (`apply_without_asking.feature`).
  const features = Array.isArray(out.features) ? (out.features as unknown[]).filter(isObject) : []
  const byId = new Map(features.map((f) => [f.id as string, f]))
  const applying = new Set<string>()
  walk(out, '', (obj) => {
    const a = obj.apply_without_asking
    if (isObject(a) && typeof a.feature === 'string') applying.add(a.feature)
  })
  // The design must have these switches off by default (the validator refuses otherwise), so a level moves them in the project's
  // settings, where a person may change them.
  const settingsOut: ProjectSettingsType = JSON.parse(JSON.stringify(settingsIn ?? {})) as ProjectSettingsType
  const values: Record<string, boolean | string | number> = { ...(settingsOut.features ?? {}) }
  const isOn = (id: string): boolean => (id in values ? values[id] === true : byId.get(id)?.default === true)
  for (const id of applying) {
    const f = byId.get(id)
    if (!f) continue
    const path = `settings.features.${id}`
    const before = values[id]
    if (preset.applyWithoutAsking === 'off') {
      if (before !== false) {
        values[id] = false
        changes.push({ path, before, after: false, text: `"${id}" is switched off, so single changes wait for your yes.` })
      }
    } else if (preset.applyWithoutAsking === 'default') {
      if (before !== undefined) {
        delete values[id]
        changes.push({ path, before, after: undefined, text: `"${id}" goes back to the way the app was made.` })
      }
    } else if (f.kind === 'switch' && f.who === 'user' && f.locked !== true && (Array.isArray(f.requires) ? (f.requires as string[]) : []).every(isOn)) {
      // Only where a person may switch it and what it needs is on already: switching one thing on never switches another one on.
      if (before !== true) {
        values[id] = true
        changes.push({ path, before, after: true, text: `"${id}" is switched on, so single changes that can be put back happen at once.` })
      }
    }
  }
  if (Object.keys(values).length) settingsOut.features = values
  else delete settingsOut.features

  // 3. Mail: the delay before an approved message goes (any decision with `send_setting`), and the ceiling on a bulk change.
  walk(out, '', (obj, path) => {
    if (typeof obj.send_setting === 'string' && preset.mailSendDelaySecondsAtLeast > 0) {
      const now = typeof obj.delay_seconds === 'number' ? obj.delay_seconds : 0
      if (now < preset.mailSendDelaySecondsAtLeast) set(obj, 'delay_seconds', `${path}.delay_seconds`, preset.mailSendDelaySecondsAtLeast, `An approved message is held for ${preset.mailSendDelaySecondsAtLeast} seconds before it goes.`)
    }
    if (obj.operation === 'organise' && preset.mailBulkCeilingAtMost !== null) {
      const now = typeof obj.ceiling === 'number' ? obj.ceiling : 200
      if (now > preset.mailBulkCeilingAtMost || obj.ceiling === undefined) {
        set(obj, 'ceiling', `${path}.ceiling`, Math.min(now, preset.mailBulkCeilingAtMost), `One request changes at most ${Math.min(now, preset.mailBulkCeilingAtMost)} messages.`)
      }
    }
  })

  return { design: out, settings: settingsOut, changes }
}

/** The design with the level's defaults applied. Pure. See `planSafetyLevel` for what changed. */
export function applySafetyLevel(design: unknown, level: SafetyLevel): Json {
  return planSafetyLevel(design, level).design
}

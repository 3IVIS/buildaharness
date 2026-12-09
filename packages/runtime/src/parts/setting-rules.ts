// The cross-field rules of a settings table, written as data, and the hook that reads a mode word with a warning. A rule says: when these settings have
// these values, these checks apply; a check says which settings must be set (optionally only when a setting has a value) and the message to give when one
// is not. The checks run in order and the first message wins, like any `SettingsRule`. Shared part (parts.setting_rules). Pure: no node:* and no DOM imports.
import type { SettingsRule } from './settings'

/** A value test: `true` is a set (truthy) setting, an array is any of those values, anything else is that exact value. */
export type SettingMatch = Record<string, unknown>

/** One check of a rule: when `if` holds (always when absent) and one of `missing` is not set, the message applies (`{key}` is replaced by that setting's value). */
export interface SettingCheckData {
  if?: SettingMatch
  missing: readonly string[]
  message: string
}

/** A rule as it is written in a design's `config.rules`. */
export interface SettingRuleData {
  when: SettingMatch
  checks: readonly SettingCheckData[]
}

function matches(config: Record<string, unknown>, test: SettingMatch | undefined): boolean {
  if (!test) return true
  return Object.entries(test).every(([key, want]) => {
    const have = config[key]
    if (want === true) return Boolean(have)
    if (Array.isArray(want)) return want.includes(have)
    return have === want
  })
}

/** The rules a design's data stands for, in the data's order. */
export function settingRulesFromData<C extends object>(rows: readonly SettingRuleData[]): SettingsRule<C>[] {
  return rows.map((row) => (config: C) => {
    const c = config as Record<string, unknown>
    if (!matches(c, row.when)) return undefined
    for (const check of row.checks) {
      if (matches(c, check.if) && check.missing.some((key) => !c[key])) return check.message.replace(/\{(\w+)\}/g, (_, key: string) => String(c[key]))
    }
    return undefined
  })
}

/**
 * The reader of a setting whose value is one of a fixed set of words: the app's own `resolve` turns any raw value into one of them, and a raw value
 * that is not one of the words is reported (naming the variable) before the resolved word is used, so a typo is visible and never silently another mode.
 */
export function warnedChoice(choices: readonly string[], resolve: (raw: string) => string): (raw: string, context: { name: string; warn: (message: string) => void }) => string {
  return (raw, { name, warn }) => {
    const resolved = resolve(raw)
    if (!choices.includes(raw)) warn(`${name}="${raw}" is not one of ${choices.join('/')}; using "${resolved}".`)
    return resolved
  }
}

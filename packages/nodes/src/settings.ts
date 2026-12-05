import type { Setting, SettingOwner, SettingSources, SettingValue } from './contract'

// weakest first: a later owner's value replaces an earlier one's
const PRECEDENCE: SettingOwner[] = ['advisor', 'user', 'operator']

/** What is wrong with a value for a setting, or undefined. */
export function settingProblem(setting: Setting, value: unknown): string | undefined {
  if (typeof value !== setting.type) return `must be a ${setting.type}`
  if (setting.choices && !setting.choices.includes(value as SettingValue)) return `must be one of ${setting.choices.join(', ')}`
  return undefined
}

/** The value of every declared setting. Throws on an unknown name, a bad value, or an owner not allowed to set it. */
export function resolveSettings(declared: Record<string, Setting> = {}, sources: SettingSources = {}): Record<string, SettingValue> {
  const values: Record<string, SettingValue> = {}
  for (const [name, setting] of Object.entries(declared)) values[name] = setting.default
  for (const owner of PRECEDENCE) {
    for (const [name, value] of Object.entries(sources[owner] ?? {})) {
      const setting = Object.prototype.hasOwnProperty.call(declared, name) ? declared[name] : undefined
      if (!setting) throw new Error(`unknown setting "${name}"`)
      if (!setting.changedBy.includes(owner)) throw new Error(`setting "${name}" may not be changed by the ${owner}`)
      const problem = settingProblem(setting, value)
      if (problem) throw new Error(`setting "${name}" ${problem}`)
      values[name] = value
    }
  }
  return values
}

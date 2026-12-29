// A project's saved settings (settings.json: what a person set where they ran it, such as the spending cap) as the starting values of
// the app `bah run` builds. What the person then sets on this machine still wins, as with any default.
import type { Project } from '@buildaharness/project'

export function withProjectSettings(project: Project): Project['design'] {
  const saved = project.settings
  if (!saved) return project.design
  const design = structuredClone(project.design) as Project['design'] & {
    settings?: Record<string, { default?: unknown; secret?: boolean }>
    features?: Record<string, { default?: unknown }> | { id: string; default?: unknown }[]
  }
  const set = (name: string | undefined, value: unknown): void => {
    const setting = name === undefined || value === undefined ? undefined : design.settings?.[name]
    if (setting && !setting.secret) setting.default = value as typeof setting.default
  }
  for (const [name, value] of Object.entries(saved.values ?? {})) set(name, value)
  set(design.model?.backend_setting, saved.model?.backend)
  set(design.model?.cap_setting, saved.limits?.spendCapUsd)
  for (const [id, on] of Object.entries(saved.features ?? {})) {
    const feature = Array.isArray(design.features) ? design.features.find((f) => f.id === id) : design.features?.[id]
    if (feature) feature.default = on as typeof feature.default
  }
  return design
}

// A brief (audience, purpose, tone, length, notes) and a writing profile (voice and terminology) that a model is told whenever it writes or talks about a text.
// Both are the writer's own words; the assistant never changes them. A profile is saved once in the settings and copied into each text that uses it.
// Pure: no node:* and no DOM imports. The shapes are checked by the app's own schema, passed in.
import type { SettingsStore } from './settings-store'

export const DEFAULT_MAX_FIELD = 600
export const DEFAULT_MAX_TERMS = 40

export interface StyleTerm {
  use: string
  instead?: string
}

/** A trimmed, cut text, or nothing when it is empty or not a text. */
export function cleanField(v: unknown, max = DEFAULT_MAX_FIELD): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim().slice(0, max)
  return t || undefined
}

/** A brief made of the listed fields: empty ones dropped; nothing when none is left. */
export function cleanBrief<K extends string>(input: Partial<Record<K, string | undefined>>, fields: readonly K[], max = DEFAULT_MAX_FIELD): Partial<Record<K, string>> | undefined {
  const brief: Partial<Record<K, string>> = {}
  for (const f of fields) {
    const v = cleanField(input[f], max)
    if (v) brief[f] = v
  }
  return Object.keys(brief).length > 0 ? brief : undefined
}

/** The terms of a profile: trimmed, empty ones and repeats (ignoring case) dropped, the list capped. */
export function cleanTerms(terms: readonly StyleTerm[] | undefined, maxTerms = DEFAULT_MAX_TERMS, maxField = DEFAULT_MAX_FIELD): StyleTerm[] {
  const seen = new Set<string>()
  const out: StyleTerm[] = []
  for (const t of terms ?? []) {
    const use = cleanField(t.use, maxField)
    if (!use || seen.has(use.toLowerCase())) continue
    seen.add(use.toLowerCase())
    const instead = cleanField(t.instead, maxField)
    out.push(instead ? { use, instead } : { use })
    if (out.length >= maxTerms) break
  }
  return out
}

export interface StyleGuideLabels {
  /** Brief fields in the order shown, each with its label. */
  brief: readonly { field: string; label: string }[]
  /** The line for the profile's voice; `{name}` is the profile name. Default `Voice ({name}): {voice}`. */
  voiceLine?: (name: string, voice: string) => string
  termInstead?: (use: string, instead: string) => string
  termAlways?: (use: string) => string
}

/** The plain text the model is given, or '' when neither a brief nor a profile is set. */
export function renderStyleGuide(brief: Readonly<Record<string, string | undefined>> | undefined, profile: { name: string; voice: string; terms: readonly StyleTerm[] } | undefined, labels: StyleGuideLabels): string {
  const lines: string[] = []
  for (const { field, label } of labels.brief) if (brief?.[field]) lines.push(`${label}: ${brief[field]}`)
  if (profile) {
    if (profile.voice) lines.push((labels.voiceLine ?? ((n, v) => `Voice (${n}): ${v}`))(profile.name, profile.voice))
    for (const t of profile.terms) lines.push(t.instead ? (labels.termInstead ?? ((u, i) => `Say "${u}", not "${i}".`))(t.use, t.instead) : (labels.termAlways ?? ((u) => `Always write "${u}" exactly so.`))(t.use))
  }
  return lines.join('\n')
}

export interface ProfileStore<P extends { id: string }> {
  load(store: SettingsStore): Promise<P[]>
  save(store: SettingsStore, profile: P): Promise<void>
  remove(store: SettingsStore, id: string): Promise<void>
}

/** The writer's saved profiles in one settings key: unreadable entries are skipped on load, a saved profile replaces one with the same id (and goes last). */
export function createProfileStore<P extends { id: string }>(key: string, parse: (raw: unknown) => P | undefined): ProfileStore<P> {
  const load = async (store: SettingsStore): Promise<P[]> => {
    const raw = await store.getSetting(key)
    if (!Array.isArray(raw)) return []
    return raw.flatMap((r) => {
      const p = parse(r)
      return p ? [p] : []
    })
  }
  return {
    load,
    async save(store, profile) {
      const all = await load(store)
      await store.setSetting(key, [...all.filter((p) => p.id !== profile.id), profile])
    },
    async remove(store, id) {
      await store.setSetting(key, (await load(store)).filter((p) => p.id !== id))
    },
  }
}

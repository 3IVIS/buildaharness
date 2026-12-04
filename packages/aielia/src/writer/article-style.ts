import type { ArticleMeta, Brief, StyleProfile } from './article-model.js'
import { StyleProfileSchema } from './article-model.js'
import type { SettingsStore } from './write-permissions.js'
import { cleanBrief, cleanField, cleanTerms, createProfileStore, renderStyleGuideLines } from '@buildaharness/runtime'

/**
 * The brief and the writing profile: what the assistant is told about audience, purpose, tone and terminology whenever it
 * proposes text or talks about the article. Both are the writer's own words; the assistant never changes them. A profile is
 * saved once in the writer's settings and copied into each article that uses it.
 */

const BRIEF_FIELDS = ['audience', 'purpose', 'tone', 'length', 'notes'] as const

/** Replaces the article's brief. Empty fields are dropped; an empty brief removes it. */
export function setBrief(meta: ArticleMeta, input: Partial<Record<(typeof BRIEF_FIELDS)[number], string | undefined>>): ArticleMeta {
  const brief: Brief | undefined = cleanBrief(input, BRIEF_FIELDS)
  const { brief: _old, ...rest } = meta
  void _old
  return brief ? { ...rest, brief } : (rest as ArticleMeta)
}

/** Normalises a profile: trims text, drops empty terms and repeats, caps the list. */
export function cleanProfile(p: { id: string; name: string; voice?: string; terms?: { use: string; instead?: string }[] }): StyleProfile | undefined {
  const name = cleanField(p.name)
  if (!name) return undefined
  return StyleProfileSchema.parse({ id: p.id, name, voice: cleanField(p.voice) ?? '', terms: cleanTerms(p.terms) })
}

/** Gives the article a copy of a profile, or removes it with null. */
export function applyProfile(meta: ArticleMeta, profile: StyleProfile | null): ArticleMeta {
  if (!profile) {
    const { style: _s, ...rest } = meta
    void _s
    return rest as ArticleMeta
  }
  return { ...meta, style: profile }
}

const GUIDE_LABELS = { brief: [{ field: 'audience', label: 'Audience' }, { field: 'purpose', label: 'Purpose' }, { field: 'tone', label: 'Tone' }, { field: 'length', label: 'Length' }, { field: 'notes', label: 'Notes' }] }

/** The plain text the assistant is given, or '' when the writer set neither a brief nor a profile. */
export function renderStyleGuide(meta: Pick<ArticleMeta, 'brief' | 'style'>): string {
  return renderStyleGuideLines(meta.brief, meta.style, GUIDE_LABELS)
}

// ----------------------------------------------------------------------------- the writer's saved profiles

const profiles = createProfileStore<StyleProfile>('writer:style-profiles', (r) => {
  const p = StyleProfileSchema.safeParse(r)
  return p.success ? p.data : undefined
})

export const loadProfiles = (store: SettingsStore): Promise<StyleProfile[]> => profiles.load(store)

export async function saveProfile(store: SettingsStore, profile: { id?: string; name: string; voice?: string; terms?: { use: string; instead?: string }[] }, newId: () => string = () => `p-${crypto.randomUUID().slice(0, 8)}`): Promise<StyleProfile | undefined> {
  const next = cleanProfile({ ...profile, id: profile.id ?? newId() })
  if (!next) return undefined
  await profiles.save(store, next)
  return next
}

export const deleteProfile = (store: SettingsStore, id: string): Promise<void> => profiles.remove(store, id)

// Language-keyed pattern tables. An app keeps its patterns as data (one entry per language, each a table of regex source strings or word lists); these
// functions compile the table across every language present, so a new language is a data addition. No pattern is declared here.

/** One regex source with the reason it states when it matches. */
export interface PatternSource { source: string; reason: string }
/** A compiled source. */
export interface CompiledPattern { pattern: RegExp; reason: string }

/** A table keyed by language code; each language holds a record of fields. */
export type LanguageTable<T> = Record<string, T>

const languages = <T>(data: LanguageTable<T>): T[] => Object.values(data)

/** One regex per language, from the string field `key` (flags default to case-insensitive). */
export function compileField<T, K extends keyof T>(data: LanguageTable<T>, key: K, flags = 'i'): RegExp[] {
  return languages(data).map((lang) => new RegExp(lang[key] as unknown as string, flags))
}

/** One compiled pattern from a source and its reason. */
export function compileSource(source: PatternSource, flags = 'i'): CompiledPattern {
  return { pattern: new RegExp(source.source, flags), reason: source.reason }
}

/** Every language's list of sources in the field `key`, compiled and joined in language order. */
export function compileSourceLists<T, K extends keyof T>(data: LanguageTable<T>, key: K, flags = 'i'): CompiledPattern[] {
  return languages(data).flatMap((lang) => (lang[key] as unknown as PatternSource[]).map((s) => compileSource(s, flags)))
}

/** Every language's list of plain strings in the field `key`, each compiled as a regex, joined in language order. */
export function compileStringLists<T, K extends keyof T>(data: LanguageTable<T>, key: K, flags = 'i'): RegExp[] {
  return languages(data).flatMap((lang) => (lang[key] as unknown as string[]).map((s) => new RegExp(s, flags)))
}

/** One pattern joining the single source of the field `key` of every language with `|`; the reason is the first language's. */
export function compileJoinedSource<T, K extends keyof T>(data: LanguageTable<T>, key: K, flags = 'i'): CompiledPattern {
  const all = languages(data)
  const first = all[0]
  if (!first) throw new Error('pattern table has no languages defined')
  return { pattern: new RegExp(all.map((l) => (l[key] as unknown as PatternSource).source).join('|'), flags), reason: (first[key] as unknown as PatternSource).reason }
}

/** The first language's text in the field `key` (the app's own wording is not translated). */
export function firstLanguageText<T, K extends keyof T>(data: LanguageTable<T>, key: K): string {
  const first = languages(data)[0]
  if (!first) throw new Error('pattern table has no languages defined')
  return first[key] as unknown as string
}

/** The union of every language's word list in the field `key`. */
export function mergeWordSets<T, K extends keyof T>(data: LanguageTable<T>, key: K): Set<string> {
  const words = new Set<string>()
  for (const lang of languages(data)) for (const w of lang[key] as unknown as string[]) words.add(w)
  return words
}

/** Keyword lists per name merged across languages, name order from the first language that has it. */
export function mergeKeywordTables(data: LanguageTable<Record<string, string[]>>): Record<string, string[]> {
  const merged: Record<string, string[]> = {}
  for (const lang of languages(data)) for (const [name, keywords] of Object.entries(lang)) merged[name] = [...(merged[name] ?? []), ...keywords]
  return merged
}

/** True if the text matches any of the patterns (every language is tried; one match is enough). */
export function testAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text))
}

/** Splits the text on each pattern in turn, trims the pieces and drops the empty ones. */
export function splitOnAny(patterns: RegExp[], text: string): string[] {
  let pieces = [text]
  for (const pattern of patterns) pieces = pieces.flatMap((piece) => piece.split(pattern))
  return pieces.map((s) => s.trim()).filter(Boolean)
}

/**
 * The words people read, in more than one language. A catalog is a plain object of messages keyed by name; English is the
 * source and decides which keys exist and which `{placeholders}` each takes. A message that depends on a number is an
 * object with one text per plural form of its language, chosen by `{count}`. Pure: no node:* and no DOM imports, only `Intl`.
 */

export type PluralForm = Intl.LDMLPluralRule
export type PluralMessage = Partial<Record<PluralForm, string>> & { other: string }
export type Message = string | PluralMessage
export type MessageCatalog = Record<string, Message>

/** A translation of `Source`: every key, each plain or plural as the source is. */
export type Translation<Source extends MessageCatalog> = {
  [K in keyof Source]: Source[K] extends string ? string : PluralMessage
}

export type MessageParams = Record<string, string | number>

export interface LanguageInfo {
  code: string
  /** The language's own name, as a language menu shows it. */
  name: string
  direction: 'ltr' | 'rtl'
}

/** The languages the apps are being translated into. Which of them can be chosen depends on the catalogs an app ships. */
export const LANGUAGES = [
  { code: 'en', name: 'English', direction: 'ltr' },
  { code: 'de', name: 'Deutsch', direction: 'ltr' },
  { code: 'es', name: 'Español', direction: 'ltr' },
  { code: 'fr', name: 'Français', direction: 'ltr' },
  { code: 'pt', name: 'Português (Brasil)', direction: 'ltr' },
  { code: 'ru', name: 'Русский', direction: 'ltr' },
  { code: 'zh', name: '简体中文', direction: 'ltr' },
  { code: 'ja', name: '日本語', direction: 'ltr' },
  { code: 'ar', name: 'العربية', direction: 'rtl' },
] as const satisfies readonly LanguageInfo[]

export type LanguageCode = (typeof LANGUAGES)[number]['code']

export const isLanguageCode = (value: unknown): value is LanguageCode => LANGUAGES.some((l) => l.code === value)

export const languageInfo = (code: LanguageCode): LanguageInfo => LANGUAGES.find((l) => l.code === code)!

/** Traditional Chinese is a different written language from the `zh` catalog, which is Simplified. */
const isTraditionalChinese = (parts: string[]): boolean =>
  parts.includes('hant') || (!parts.includes('hans') && parts.some((p) => p === 'tw' || p === 'hk' || p === 'mo'))

/**
 * The first of the person's preferred languages (`navigator.languages`, or the system's) that there is a catalog for,
 * else English. Regions are ignored ("de-AT" reads German), except that Traditional Chinese does not read Simplified.
 */
export function matchLanguage(preferences: readonly string[], available: readonly LanguageCode[]): LanguageCode {
  for (const preference of preferences) {
    const [primary = '', ...rest] = preference.toLowerCase().split(/[-_]/)
    if (primary === 'zh' && isTraditionalChinese(rest)) continue
    if (isLanguageCode(primary) && available.includes(primary)) return primary
  }
  return 'en'
}

const PLACEHOLDER = /\{(\w+)\}/g

export type Translator<Source extends MessageCatalog> = (key: keyof Source & string, params?: MessageParams) => string

/**
 * `t(key, params)` for one language. Numbers are written the way the language writes them. A placeholder without a
 * value stays as written, which is easier to notice and report than a gap.
 */
export function createTranslator<Source extends MessageCatalog>(source: Source, language: LanguageCode, translation?: Translation<Source>): Translator<Source> {
  const plurals = new Intl.PluralRules(language)
  const numbers = new Intl.NumberFormat(language)
  return (key, params = {}) => {
    const message: Message = (translation ?? source)[key] ?? source[key] ?? key
    const text = typeof message === 'string' ? message : (message[plurals.select(Number(params.count ?? 0))] ?? message.other)
    return text.replace(PLACEHOLDER, (all, name: string) => {
      const value = params[name]
      return value === undefined ? all : typeof value === 'number' ? numbers.format(value) : value
    })
  }
}

const placeholders = (message: Message): string[] => {
  const texts = typeof message === 'string' ? [message] : Object.values(message)
  return [...new Set(texts.flatMap((text) => [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!)))].sort()
}

/**
 * What is wrong with a translation, as readable lines; empty when nothing is. For a test beside each catalog: the type
 * already catches a missing key, but not an empty text, a lost placeholder or a missing plural form.
 */
export function translationProblems(source: MessageCatalog, translation: MessageCatalog, language: LanguageCode): string[] {
  const problems: string[] = []
  // The forms a count people meet can take. "many" in Spanish, French and Portuguese is only for millions, and falls back to "other".
  const rules = new Intl.PluralRules(language)
  const forms = [...new Set(Array.from({ length: 201 }, (_, n) => rules.select(n)))]
  for (const [key, original] of Object.entries(source)) {
    const message = translation[key]
    if (message === undefined) {
      problems.push(`${key}: missing`)
      continue
    }
    if ((typeof message === 'string') !== (typeof original === 'string')) {
      problems.push(`${key}: ${typeof original === 'string' ? 'should be one text' : 'should have plural forms'}`)
      continue
    }
    if (typeof message !== 'string') {
      for (const form of forms) if (message[form] === undefined) problems.push(`${key}: no "${form}" form`)
    }
    if ((typeof message === 'string' ? [message] : Object.values(message)).some((text) => !text.trim())) problems.push(`${key}: empty text`)
    const wanted = placeholders(original).join(', ')
    const got = placeholders(message).join(', ')
    if (wanted !== got) problems.push(`${key}: placeholders {${got}} instead of {${wanted}}`)
  }
  for (const key of Object.keys(translation)) if (!(key in source)) problems.push(`${key}: not in the English catalog`)
  return problems
}

let current: { language: LanguageCode; catalogs: Record<string, MessageCatalog> } = { language: 'en', catalogs: {} }

/**
 * The language of everything `messages` returns from now on, with the translated catalog of each area. One language per
 * process: an app serving several people at once builds its own translators with `createTranslator` instead.
 */
export function setMessageLanguage(language: LanguageCode, catalogs: Record<string, MessageCatalog> = {}): void {
  current = { language, catalogs }
}

export const messageLanguage = (): LanguageCode => current.language

const areas = new Map<string, MessageCatalog>()

/** The English catalog of every area loaded so far, for a translation to be made from and checked against. */
export const englishCatalogs = (): Record<string, MessageCatalog> => Object.fromEntries(areas)

/**
 * `t` for one area's English catalog, in the language in use when it is called: call it while drawing or answering, not
 * while a module loads. `area` names the catalog among the translations.
 */
export function messages<Source extends MessageCatalog>(area: string, english: Source): Translator<Source> {
  areas.set(area, english)
  let made: { from: typeof current; t: Translator<Source> } | undefined
  return (key, params) => {
    if (made?.from !== current) made = { from: current, t: createTranslator(english, current.language, current.catalogs[area] as Translation<Source> | undefined) }
    return made.t(key, params)
  }
}

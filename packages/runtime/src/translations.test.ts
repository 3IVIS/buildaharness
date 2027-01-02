import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { englishCatalogs, translationProblems, type LanguageCode, type MessageCatalog } from './i18n'

// Everything that declares messages, so that its English catalog is registered before the comparison.
await import('./index')
await import('./browser')
await import('./mail')
await import('./web')

// This package's own words are translated here, so that any app built on it has them.
const folder = join(__dirname, '..', 'translations')
const own = () => Object.entries(englishCatalogs()).filter(([area]) => area.startsWith('runtime.'))

describe.each(readdirSync(folder))('translations/%s', (file) => {
  it('has every message of this package, with its placeholders and plural forms, and nothing else', () => {
    const translation = JSON.parse(readFileSync(join(folder, file), 'utf8')) as Record<string, MessageCatalog>
    const language = file.replace('.json', '') as LanguageCode
    const problems = own().flatMap(([area, source]) => translationProblems(source, translation[area] ?? {}, language).map((p) => `${area} ${p}`))
    const unknown = Object.keys(translation).filter((area) => !own().some(([name]) => name === area))
    expect([...problems, ...unknown]).toEqual([])
  })
})

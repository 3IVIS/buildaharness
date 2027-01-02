import type { Translations } from '../../shared-ui/language'

const files = import.meta.glob<Translations>('./*.json', { eager: true, import: 'default' })

/** Spanish: every file's areas together. An area may be split over files, so its messages are merged. */
const spanish: Translations = {}
for (const file of Object.values(files)) {
  for (const [area, messages] of Object.entries(file)) spanish[area] = { ...spanish[area], ...messages }
}

export default spanish

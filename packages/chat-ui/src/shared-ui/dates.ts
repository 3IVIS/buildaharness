import { dateLocale } from './language'

/** A day in the person's own time zone, as YYYY-MM-DD. */
export const localDay = (now: Date = new Date()): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** When a version or a change was made, as the histories show it ("Sep 3, 4:05 PM"). */
export const formatWhen = (at: string): string => new Date(at).toLocaleString(dateLocale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

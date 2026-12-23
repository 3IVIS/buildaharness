/**
 * Part: dates written as an iCalendar file of all-day events (RFC 5545), which any calendar program can open. The ids keep a second
 * import from doubling the events where the program supports that. Pure: the moment of writing is given.
 */

export interface CalendarDate {
  /** Stable for the same thing from one export to the next. */
  id: string
  /** YYYY-MM-DD. */
  date: string
  title: string
  note?: string
}

const escape = (text: string): string => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')
const compact = (date: string): string => date.replace(/-/g, '')
const nextDay = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** A line folded so that none is longer than 75 bytes, never inside a character. */
function fold(line: string): string {
  const bytes = new TextEncoder()
  let out = ''
  let used = 0
  for (const char of line) {
    const size = bytes.encode(char).length
    if (used + size > 75) {
      out += '\r\n '
      used = 1
    }
    out += char
    used += size
  }
  return out
}

/** The file's text. `product` names the program that wrote it; `at` is an ISO moment. Entries with no real date are left out. */
export function writeCalendar(dates: readonly CalendarDate[], options: { product: string; at: string }): string {
  const stamp = `${options.at.replace(/[-:]/g, '').slice(0, 15)}Z`
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${escape(options.product)}//EN`]
  for (const d of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || Number.isNaN(Date.parse(d.date))) continue
    lines.push('BEGIN:VEVENT', `UID:${escape(d.id)}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact(d.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(d.date))}`, `SUMMARY:${escape(d.title)}`)
    if (d.note) lines.push(`DESCRIPTION:${escape(d.note)}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}

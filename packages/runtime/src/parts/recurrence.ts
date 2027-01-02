import { messages } from '../i18n'
/**
 * Part: when something that repeats is due. A rule (by hand, once, every N hours, or daily / weekdays / weekly / monthly at a time in an
 * IANA time zone), the time up to which it has been dealt with and the current time give: run now or not, and when it comes next. Times are
 * epoch milliseconds, the clock is a parameter, zones come from `Intl`. A local time the clock jumps over runs at the next minute that
 * exists; a local time that happens twice runs at the first of the two only. Pure.
 */

interface Zoned {
  /** IANA name, e.g. "Europe/London". */
  zone: string
  /** "HH:MM", 24-hour, in that zone. */
  time: string
}

export type RecurrenceRule =
  | { kind: 'manual' }
  | ({ kind: 'once'; date: string } & Zoned)
  | { kind: 'hours'; every: number }
  | ({ kind: 'daily' } & Zoned)
  /** Monday to Friday. */
  | ({ kind: 'weekdays' } & Zoned)
  /** `weekday` 0 is Sunday. */
  | ({ kind: 'weekly'; weekday: number } & Zoned)
  /** `day` 1 to 31; in a shorter month, its last day. */
  | ({ kind: 'monthly'; day: number } & Zoned)

export type RecurrenceProblem = 'bad_kind' | 'bad_time' | 'bad_date' | 'bad_weekday' | 'bad_day' | 'bad_interval' | 'bad_zone'

/** What to do with times that passed unattended. */
export type MissedPolicy = 'run_once' | 'skip'

export interface DueRunInput {
  /** Every time at or before this has been dealt with: the last `through`, or when the rule was switched on or last edited. */
  since: number
  now: number
  missed?: MissedPolicy
  /** How late a check may be and still count as on time. Default 5 minutes. */
  graceMs?: number
}

export interface DueRun {
  /** `run`: start one run. `miss`: times passed and the policy is to skip them. `wait`: nothing to do. At most one run, never a backlog. */
  action: 'run' | 'miss' | 'wait'
  /** The time being run or missed: the latest one that passed. */
  at?: number
  /** It passed longer ago than the grace (a catch-up, or a miss). */
  late?: boolean
  /** Pass this as `since` next time. */
  through: number
  /** The first time after `now`; null when there is none. */
  next: number | null
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const DEFAULT_GRACE = 5 * 60_000

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone)
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(zone, found)
  }
  return found
}

/** The wall clock of `zone` at an instant, written as if it were UTC. */
function wallClock(zone: string, instant: number): number {
  const fields: Record<string, number> = {}
  for (const { type, value } of formatter(zone).formatToParts(instant)) fields[type] = Number(value)
  return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second)
}

function offsetAt(zone: string, instant: number): number {
  const whole = Math.floor(instant / 1000) * 1000
  return wallClock(zone, whole) - whole
}

/** The instant a wall-clock time (written as UTC) happens in `zone`: the first of two, or the next existing minute. */
function instantOf(zone: string, wall: number): number {
  const before = offsetAt(zone, wall - 2 * DAY)
  const after = offsetAt(zone, wall + 2 * DAY)
  const exact = [wall - before, wall - after].filter((t) => wallClock(zone, t) === wall)
  if (exact.length) return Math.min(...exact)
  // The clock jumped over it: find the first minute on the far side of the jump.
  let low = Math.min(wall - before, wall - after)
  let high = Math.max(wall - before, wall - after)
  while (high - low > 60_000) {
    const middle = low + Math.floor((high - low) / 120_000) * 60_000
    if (wallClock(zone, middle) >= wall) high = middle
    else low = middle
  }
  return high
}

function minutesOf(time: string): number | undefined {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined
}

function dayOf(date: string): number | undefined {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(date) ? at : undefined
}

const within = (value: unknown, low: number, high: number): boolean => Number.isInteger(value) && (value as number) >= low && (value as number) <= high

/** Why a rule cannot be used, or nothing. The other functions expect a rule that passes. */
export function recurrenceProblem(rule: RecurrenceRule): RecurrenceProblem | undefined {
  if (rule.kind === 'manual') return undefined
  if (rule.kind === 'hours') return within(rule.every, 1, 24 * 366) ? undefined : 'bad_interval'
  if (!['once', 'daily', 'weekdays', 'weekly', 'monthly'].includes(rule.kind)) return 'bad_kind'
  if (typeof rule.time !== 'string' || minutesOf(rule.time) === undefined) return 'bad_time'
  if (typeof rule.zone !== 'string' || !rule.zone) return 'bad_zone'
  try {
    formatter(rule.zone)
  } catch {
    return 'bad_zone'
  }
  if (rule.kind === 'once' && (typeof rule.date !== 'string' || dayOf(rule.date) === undefined)) return 'bad_date'
  if (rule.kind === 'weekly' && !within(rule.weekday, 0, 6)) return 'bad_weekday'
  if (rule.kind === 'monthly' && !within(rule.day, 1, 31)) return 'bad_day'
  return undefined
}

type CalendarRule = Exclude<RecurrenceRule, { kind: 'manual' | 'hours' | 'once' }>

function falls(rule: CalendarRule, day: number): boolean {
  const date = new Date(day)
  const weekday = date.getUTCDay()
  if (rule.kind === 'weekdays') return weekday >= 1 && weekday <= 5
  if (rule.kind === 'weekly') return weekday === rule.weekday
  if (rule.kind !== 'monthly') return true
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  return date.getUTCDate() === Math.min(rule.day, last)
}

/** The first time of a calendar rule after `from` (step 1), or the last one at or before it (step -1). */
function search(rule: CalendarRule, from: number, step: 1 | -1): number | null {
  const minutes = minutesOf(rule.time)! * 60_000
  let day = Math.floor(wallClock(rule.zone, from) / DAY) * DAY - step * 2 * DAY
  for (let i = 0; i < 70; i++, day += step * DAY) {
    if (!falls(rule, day)) continue
    const at = instantOf(rule.zone, day + minutes)
    if (step === 1 ? at > from : at <= from) return at
  }
  return null
}

const onceAt = (rule: Extract<RecurrenceRule, { kind: 'once' }>): number => instantOf(rule.zone, dayOf(rule.date)! + minutesOf(rule.time)! * 60_000)

/** The first time strictly after `after`, or null. `every N hours` counts from `anchor` (default `after`). */
export function nextOccurrence(rule: RecurrenceRule, after: number, anchor: number = after): number | null {
  if (rule.kind === 'manual') return null
  if (rule.kind === 'once') {
    const at = onceAt(rule)
    return at > after ? at : null
  }
  if (rule.kind !== 'hours') return search(rule, after, 1)
  const step = rule.every * HOUR
  return anchor + Math.max(1, Math.floor((after - anchor) / step) + 1) * step
}

/** Whether to run now, and when next. However many times passed since `since`, the answer is at most one run. */
export function dueRun(rule: RecurrenceRule, input: DueRunInput): DueRun {
  const { since, now, missed = 'run_once', graceMs = DEFAULT_GRACE } = input
  let at: number | null = null
  if (rule.kind === 'once') at = onceAt(rule)
  else if (rule.kind === 'hours') at = since + Math.floor((now - since) / (rule.every * HOUR)) * rule.every * HOUR
  else if (rule.kind !== 'manual') at = search(rule, now, -1)

  if (at === null || at <= since || at > now) return { action: 'wait', through: since, next: nextOccurrence(rule, Math.max(now, since), since) }
  const late = now - at > graceMs
  return { action: late && missed === 'skip' ? 'miss' : 'run', at, late, through: at, next: nextOccurrence(rule, now, at) }
}

const english = {
  byHand: 'by hand only',
  everyHour: { one: 'every hour', other: 'every {count} hours' },
  onceOn: 'once on {date} at {time} {zone}',
  sunday: 'every Sunday at {time} {zone}',
  monday: 'every Monday at {time} {zone}',
  tuesday: 'every Tuesday at {time} {zone}',
  wednesday: 'every Wednesday at {time} {zone}',
  thursday: 'every Thursday at {time} {zone}',
  friday: 'every Friday at {time} {zone}',
  saturday: 'every Saturday at {time} {zone}',
  monthlyOn: 'monthly on day {day} at {time} {zone}',
  daily: 'daily at {time} {zone}',
  weekdays: 'weekdays at {time} {zone}',
}
const t = messages('runtime.recurrence', english)

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

/** A rule in words, for showing to a person. */
export function recurrenceWords(rule: RecurrenceRule): string {
  switch (rule.kind) {
    case 'manual': return t('byHand')
    case 'hours': return t('everyHour', { count: rule.every })
    case 'once': return t('onceOn', { date: rule.date, time: rule.time, zone: rule.zone })
    case 'weekly': return t(DAY_KEYS[rule.weekday] ?? 'sunday', { time: rule.time, zone: rule.zone })
    case 'monthly': return t('monthlyOn', { day: String(rule.day), time: rule.time, zone: rule.zone })
    default: return t(rule.kind, { time: rule.time, zone: rule.zone })
  }
}

/** A rule as the text fields of a form. Fields a rule's kind does not use keep a starting value. */
export interface RecurrenceFields {
  kind: RecurrenceRule['kind']
  time: string
  zone: string
  date: string
  weekday: string
  day: string
  every: string
}

export function recurrenceFields(rule: RecurrenceRule, defaultZone: string): RecurrenceFields {
  const given = rule as Partial<Record<Exclude<keyof RecurrenceFields, 'kind'>, string | number>>
  return {
    kind: rule.kind,
    time: String(given.time ?? '09:00'),
    zone: String(given.zone ?? defaultZone),
    date: String(given.date ?? ''),
    weekday: String(given.weekday ?? 1),
    day: String(given.day ?? 1),
    every: String(given.every ?? 1),
  }
}

/** The rule the fields describe. It is not checked: ask `recurrenceProblem`. */
export function ruleFromFields(f: RecurrenceFields): RecurrenceRule {
  const zoned = { zone: f.zone.trim(), time: f.time }
  switch (f.kind) {
    case 'manual': return { kind: 'manual' }
    case 'hours': return { kind: 'hours', every: Number(f.every) }
    case 'once': return { kind: 'once', date: f.date, ...zoned }
    case 'weekly': return { kind: 'weekly', weekday: Number(f.weekday), ...zoned }
    case 'monthly': return { kind: 'monthly', day: Number(f.day), ...zoned }
    default: return { kind: f.kind, ...zoned }
  }
}

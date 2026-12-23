// What a list of routines shows: one row each, and the counts for the header. Pure, so every screen says the same.
import { recurrenceWords } from '@buildaharness/runtime'
import { routineProblems } from './checks.js'
import type { Routine, RoutineRun } from './model.js'

/** A cost in words: a cheap run costs fractions of a cent, which two places would show as nothing. */
export function usdText(usd: number): string {
  if (usd > 0 && usd < 0.001) return 'under $0.001'
  return `$${usd >= 1 || usd === 0 || Math.abs(usd * 100 - Math.round(usd * 100)) < 1e-9 ? usd.toFixed(2) : usd.toFixed(3)}`
}

export interface RoutineRow {
  id: string
  name: string
  on: boolean
  schedule: string
  steps: number
  /** How many of its runs wait for the person. */
  waiting: number
  /** Why it cannot be turned on; empty when it can. */
  problems: string[]
}

export interface RoutineOverview {
  rows: RoutineRow[]
  on: number
  waiting: number
  /** What today's runs have cost, by the local date of `now`. */
  todayUsd: number
}

export function routineOverview(routines: readonly Routine[], runs: readonly RoutineRun[], now: number): RoutineOverview {
  const today = new Date(now).toDateString()
  const rows = [...routines]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      name: r.name,
      on: r.on,
      schedule: recurrenceWords(r.schedule.rule),
      steps: r.steps.length,
      waiting: runs.filter((run) => run.routineId === r.id && run.state === 'waiting_for_approval').length,
      problems: routineProblems(r).map((p) => p.message),
    }))
  return {
    rows,
    on: rows.filter((r) => r.on).length,
    waiting: rows.reduce((sum, r) => sum + r.waiting, 0),
    todayUsd: runs.filter((run) => new Date(run.startedAt).toDateString() === today).reduce((sum, run) => sum + (run.costUsd ?? 0), 0),
  }
}

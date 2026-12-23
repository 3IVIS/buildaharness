import { createRoutine, type Routine, type RoutineRun } from '@buildaharness/aielia'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { createRoutinesServices, type RoutinesServices } from './routines-services'

const DAY = 24 * 3_600_000

function sampleRoutine(timeZone: string): Routine {
  return {
    ...createRoutine({ id: 'sample-price-watch', name: 'Price watch', description: 'Tell Sam when the price of the desk lamp changes.' }),
    schedule: { rule: { kind: 'weekly', weekday: 1, time: '07:00', zone: timeZone }, missed: 'run_once' },
    steps: [
      { id: 'page', order: 0, title: 'Read the price page', type: 'fetch_page', url: 'https://example.com/desk-lamp' },
      { id: 'changed', order: 1, title: 'Changed since last run?', type: 'changed_since_last', input: 'page' },
      { id: 'draft', order: 2, title: 'Write the email', type: 'write_email', instructions: 'Say what the price is now, in two sentences.', inputs: ['page'], onlyIf: 'changed' },
      { id: 'send', order: 3, title: 'Send it to Sam', type: 'send_email', draft: 'draft', to: ['sam@example.org'], onlyIf: 'changed' },
    ],
  }
}

/** Two recorded runs: a week with no change and a week with one. Made up; nothing was fetched or sent. */
function sampleRuns(routine: Routine, now: number): RoutineRun[] {
  const run = (id: string, startedAt: number, changed: boolean, price: string): RoutineRun => ({
    formatVersion: 1, id, routineId: routine.id, revision: routine.revision, trigger: 'schedule', state: 'done', startedAt, endedAt: startedAt + 4000, costUsd: changed ? 0.01 : 0,
    steps: [
      { stepId: 'page', state: 'done', output: `Desk lamp. Price: ${price}.`, ms: 900 },
      { stepId: 'changed', state: 'done', output: changed ? 'yes' : 'no', ms: 2 },
      changed ? { stepId: 'draft', state: 'done', output: `Subject: Desk lamp price\nThe desk lamp now costs ${price}. It was 49 EUR before.`, ms: 2500, costUsd: 0.01 } : { stepId: 'draft', state: 'skipped' },
      changed ? { stepId: 'send', state: 'done', output: 'Sent to sam@example.org after approval.', ms: 600 } : { stepId: 'send', state: 'skipped' },
    ],
  })
  return [run('sample-run-1', now - 8 * DAY, false, '49 EUR'), run('sample-run-2', now - DAY, true, '42 EUR')]
}

/** Routines with no key: the real screen on a sample held in memory only. It has no model and nothing is written to this browser. */
export async function createSampleRoutinesServices(now = Date.now()): Promise<RoutinesServices> {
  const services = createRoutinesServices({ routines: new InMemoryAdapter(), runs: new InMemoryAdapter() })
  const routine = sampleRoutine(Intl.DateTimeFormat().resolvedOptions().timeZone)
  await services.store.update(routine.id, () => routine)
  for (const run of sampleRuns(routine, now)) await services.store.saveRun(run)
  return services
}

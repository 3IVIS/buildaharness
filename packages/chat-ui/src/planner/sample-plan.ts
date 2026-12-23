import { createSampleMode, InMemoryAdapter } from '@buildaharness/runtime'
import type { AssistantConfig } from '@buildaharness/aielia'
import { createPlanServices, type PlanServices } from './plan-services'

/** What the page says wherever a model would have answered. */
export const SAMPLE_MESSAGE = 'This is only a sample, so Aielia is not answering here. Add your AI key in Settings to try this on your own plan'

const sample = createSampleMode({ backend: 'sample', message: SAMPLE_MESSAGE })

/** A day `offset` days from `today`, as the plan writes days, so the sample never looks long overdue. */
function dayFrom(today: Date, offset: number): string {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The office move, as the Markdown the app itself imports and exports. */
export function sampleMarkdown(today = new Date()): string {
  const day = (offset: number): string => dayFrom(today, offset)
  return `# Office move

goal: Move the team to the new office without losing a working week
done means: Everyone works from the new office and the old lease is handed back
project start: ${day(-14)}
deadline: ${day(60)}

- Lease and permits
  - [x] Sign the new lease
    duration: 3d
    started: ${day(-14)}
    finished: ${day(-10)}
    owner: Sam
  - [ ] Get the fit-out permit
    status: doing
    duration: 10d
    started: ${day(-7)}
    owner: Sam
    after: 1.1
- Fit-out
  - [ ] Choose the contractor
    duration: 5d
    owner: Priya
    done when: a signed quote with dates
  - [ ] Build the meeting rooms
    duration: 15d
    after: 1.2: work may not start without the permit
    after: 2.1
  - [ ] Install network cabling
    duration: 4d
    after: 2.1
- Moving day
  - [ ] Book the movers
    duration: 2d
    owner: Priya
  - [ ] Pack the old office
    duration: 3d
    after: 3.1
  - [ ] Move and set up desks
    duration: 2d
    after: 2.2
    after: 2.3
    after: 3.2
  - [ ] Hand back the old office
    duration: 1d
    after: 3.3 lag 2
`
}

/**
 * What the page opens: the visitor's own storage when there is a key, when they chose to keep plans of their own, or when plans are
 * already kept here; otherwise the sample.
 */
export async function chooseSample(own: PlanServices, config: AssistantConfig, keepOwn: boolean): Promise<{ services: PlanServices; sample: boolean }> {
  if (keepOwn || (await own.plans.list()).length > 0) return { services: own, sample: false }
  return { services: await createSamplePlanServices(config), sample: true }
}

/**
 * Plan with no key: the real screen on a sample plan held in memory only (nothing is written to this browser). Hand edits work;
 * whatever would call a model says it is a sample.
 */
export async function createSamplePlanServices(config: AssistantConfig): Promise<PlanServices> {
  const services = await createPlanServices(config, { memory: new InMemoryAdapter(), llm: sample.llm(), noModel: `${SAMPLE_MESSAGE}.`, hostName: 'browser' })
  const made = await services.plans.importNew(sampleMarkdown(), 'markdown')
  if (!made.ok) throw new Error(`The sample plan could not be read: ${made.reason}`)
  const { id } = made.plan
  await services.plans.addRecordEntry(id, 'decisions', 'Move on a Friday so the weekend absorbs problems')
  await services.plans.saveSnapshot(id, 'First draft')
  return services
}

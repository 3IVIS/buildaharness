// What a design's `scheduled_steps` section becomes: jobs that the app's user makes (an ordered list of steps and a schedule), kept,
// run when due and on demand. Composed from `parts.recurrence`, `step_refs`, `step_run`, `code_steps`, `model_steps`, `run_store` and
// `scheduled_runs`. No step here acts on a named target, so nothing waits for approval. A design without the section gets nothing.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { str } from './text.js'
import { assemble, KIT, lit, RT, type, value, type SectionFile } from './section-support.js'

type ScheduledSteps = NonNullable<AppDesign['scheduled_steps']>

/** The generated module after its constants. It holds no backtick and no `${`, so it can be written here as it is. */
const BODY = String.raw`
export interface JobStep {
  id: string
  type: StepType
  /** What the person wrote: a URL, a query, instructions. Never filled in by a model or a page. */
  config: Record<string, unknown>
  /** Earlier steps whose outputs this step is given. */
  from?: string[]
  /** The step runs only when that earlier step answered yes. */
  onlyIf?: string
}

export interface Job {
  id: string
  name: string
  on: boolean
  /** Grows with every change: a run started before it is not carried on. */
  revision: number
  rule: RecurrenceRule
  missed: MissedPolicy
  steps: JobStep[]
}

export interface JobRun {
  id: string
  jobId: string
  revision: number
  trigger: ScheduledTrigger
  startedAt: number
  state: 'running' | 'done' | 'failed' | 'stopped' | 'skipped' | 'missed'
  reason?: string
  steps: StepRecord[]
}

export interface JobPorts {
  /** A separate store for each name: listing reads every record of one. */
  memory: (name: 'jobs' | 'runs' | 'state') => MemoryAdapter
  /** The model of the model steps. Give one that already carries the spending cap. */
  client: ILLMClient
  steps?: Pick<CodeStepPorts, 'web' | 'search' | 'notify' | 'saveNote'>
  /** Between processes; without it only this process is guarded. */
  lock?: FileLock
  now?: () => number
  newId?: () => string
}

/** What a step must have been given by the person. */
const REQUIRED: Record<StepType, readonly string[]> = {
  fetch_page: ['url'],
  changed: [],
  web_search: ['query'],
  notify: ['message'],
  save_note: ['noteTitle'],
  ask_model: ['task', 'instructions'],
  write_message: ['instructions'],
}

/** Why a job cannot be kept, in words; empty when it can. */
export function jobProblems(job: Job): string[] {
  const problems: string[] = []
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(job.id)) problems.push('the id may hold letters, digits, - and _')
  const rule = recurrenceProblem(job.rule)
  if (rule) problems.push('the schedule is not usable: ' + rule)
  if (job.steps.length === 0) problems.push('it has no step')
  if (new Set(job.steps.map((s) => s.id)).size !== job.steps.length) problems.push('two steps have the same id')
  for (const step of job.steps) {
    if (!STEP_TYPES.includes(step.type)) {
      problems.push('step ' + step.id + ': "' + step.type + '" is not offered here')
      continue
    }
    for (const key of REQUIRED[step.type]) if (typeof step.config[key] !== 'string' || !step.config[key]) problems.push('step ' + step.id + ' has no ' + key)
    if (step.type === 'changed' && step.from?.length !== 1) problems.push('step ' + step.id + ' compares exactly one earlier output')
  }
  const broken = stepRefProblems(job.steps, {
    refs: (step) => [...(step.from ?? []).map((to) => ({ name: 'from', to })), ...(step.onlyIf !== undefined ? [{ name: 'onlyIf', to: step.onlyIf, kinds: ['yes'] }] : [])],
    gives: (step) => (step.type === 'changed' || (step.type === 'ask_model' && step.config.task === 'judge') ? 'yes' : 'text'),
  })
  for (const p of broken) problems.push('step ' + p.stepId + ': ' + p.name + ' ' + p.code)
  return problems
}

const planOf = (job: Job): StepRunPlan => ({
  id: job.id,
  revision: job.revision,
  steps: job.steps.map((step) => ({
    id: step.id,
    node: 'job.' + step.type,
    // what a step saw, or noted, is kept under its own id
    config: step.type === 'changed' || step.type === 'save_note' ? { ...step.config, key: step.id } : step.config,
    inputs: (step.from ?? []).map((from) => ({ name: step.type === 'changed' ? 'input' : from, from })),
    ...(step.onlyIf !== undefined && { onlyIf: step.onlyIf }),
  })),
})

export function createJobs({ memory, client, steps, lock, now = Date.now, newId = () => crypto.randomUUID() }: JobPorts) {
  const flows = memory('state')
  const store = createRunStore<Job, JobRun>({
    items: createAdapterRecordStore<Job>(memory('jobs')),
    runs: createAdapterRecordStore<JobRun>(memory('runs')),
    itemId: (job) => job.id,
    runInfo: (run) => ({ id: run.id, itemId: run.jobId, startedAt: run.startedAt, ended: run.state !== 'running' }),
    retention: { maxRuns: KEPT_RUNS },
    ...(lock && { claim: lock.claim }),
    now,
    exchange: {
      kind: KIND,
      read: (raw) => {
        const job = raw as Job
        const usable = typeof job === 'object' && job !== null && Array.isArray(job.steps) && typeof job.rule === 'object' && job.steps.every((s) => typeof s?.config === 'object') && jobProblems(job).length === 0
        return usable ? { ok: true, value: job, from: 1, migrated: false } : { ok: false, reason: 'not a usable job', code: 'damaged' }
      },
      // an imported job arrives switched off
      onImport: (job) => ({ ...job, on: false }),
      withId: (job, id) => ({ ...job, id }),
      newId,
    },
  })
  // what a step saw counts only when its run succeeded
  const seen = (runId: string) => createStagedMemory(flows, 'seen:' + runId)

  const runner = createScheduledRuns<Job, JobRun>({
    store,
    state: flows,
    ...(lock && { lock }),
    now,
    newId,
    maxFailures: MAX_FAILURES,
    item: ({ id, on, rule, missed }) => ({ id, on, rule, missed, maxRunMs: MAX_RUN_MS }),
    run: (run) => ({
      id: run.id,
      itemId: run.jobId,
      startedAt: run.startedAt,
      ended: run.state !== 'running',
      ...(run.trigger !== 'test' && (run.state === 'done' || run.state === 'failed') && { outcome: run.state }),
      costUsd: 0,
    }),
    switched: (job, on) => ({ ...job, on: on && jobProblems(job).length === 0 }),
    create: (job, { id, trigger, now: at }) => ({ id, jobId: job.id, revision: job.revision, trigger, startedAt: at, state: 'running', steps: [] }),
    end: (run, { state, reason }) => ({ ...run, state, reason }),
    async advance(job, run, context) {
      if (run.revision !== job.revision) return { ...run, state: 'stopped', reason: 'the job has changed since this run started' }
      const code = createCodeSteps({ ...steps, seen: seen(run.id), runId: run.id, scope: job.id, remember: run.trigger !== 'test' })
      const model = createModelSteps({ client })
      const nodes = createFunctionNodes({
        'job.fetch_page': code.fetchPage,
        'job.changed': code.changedSince,
        'job.web_search': code.webSearch,
        'job.notify': code.notify,
        'job.save_note': code.saveNote,
        'job.ask_model': model.askModel,
        'job.write_message': model.writeMessage,
      })
      const outcome = await advanceStepRun(planOf(job), run.id, { nodes, store: flows, signal: context.signal, now, ...(lock && { claim: lock.claim }) }, { previous: run.steps })
      // no step here waits for a person, so anything but done or stopped has failed
      const state = outcome.state === 'done' || outcome.state === 'stopped' ? outcome.state : 'failed'
      return { ...run, state, steps: outcome.steps, ...(outcome.reason !== undefined && { reason: outcome.reason }) }
    },
    ended: (_job, run) => (run.state === 'done' ? seen(run.id).commit() : seen(run.id).drop()),
  })

  return {
    ...runner,
    list: async () => (await store.list()).items,
    runs: (jobId: string) => store.runsOf(jobId),
    remove: (jobId: string) => store.remove(jobId),
    exportJobs: (ids?: string[]) => store.exportItems(ids),
    importJobs: (text: string) => store.importItems(text),
    /** Keeps a new or changed job. A new one starts switched off; setOn switches it on. */
    async save(job: Job): Promise<{ ok: true; job: Job } | { ok: false; problems: string[] }> {
      const problems = jobProblems(job)
      if (problems.length) return { ok: false, problems }
      const stored = await store.update(job.id, (current) => ({ ...job, on: current?.on ?? false, revision: (current?.revision ?? 0) + 1 }))
      return { ok: true, job: stored! }
    },
  }
}
`

function moduleFile(s: ScheduledSteps, header: string): string {
  const code = [
    'const KIND = ' + str(s.noun + '-jobs'),
    'export type StepType = ' + s.steps.map(str).join(' | '),
    'export const STEP_TYPES: readonly StepType[] = ' + lit(s.steps),
    'const MAX_FAILURES = ' + (s.max_failures ?? 3),
    'const KEPT_RUNS = ' + (s.keep_runs ?? 50),
    'const MAX_RUN_MS = ' + (s.max_run_minutes ?? 10) * 60_000,
    BODY.trimEnd(),
    '',
  ].join('\n')
  // REQUIRED names every step type, so it is typed by the part's full set rather than by the offered ones
  const typed = code.replace('const REQUIRED: Record<StepType, readonly string[]>', 'const REQUIRED: Record<string, readonly string[]>').replace('REQUIRED[step.type]', 'REQUIRED[step.type]!')
  const values = ['advanceStepRun', 'createAdapterRecordStore', 'createCodeSteps', 'createFunctionNodes', 'createModelSteps', 'createRunStore', 'createScheduledRuns', 'createStagedMemory', 'recurrenceProblem', 'stepRefProblems']
  const types = ['CodeStepPorts', 'FileLock', 'ILLMClient', 'MemoryAdapter', 'MissedPolicy', 'RecurrenceRule', 'ScheduledTrigger', 'StepRecord', 'StepRunPlan']
  return assemble(header, typed, [...values.map((n) => value(RT, n)), ...types.map((n) => type(RT, n))])
}

const TEST = String.raw`
const JOB: Job = {
  id: 'watch',
  name: 'Watch',
  on: false,
  revision: 0,
  rule: { kind: 'hours', every: 1 },
  missed: 'run_once',
  steps: STEPS,
}

function setup() {
  let time = Date.parse('2027-03-01T08:00:00Z')
  const stores = new Map<string, InMemoryAdapter>()
  const memory = (name: string) => stores.get(name) ?? stores.set(name, new InMemoryAdapter()).get(name)!
  const notes: string[] = []
  const llm = scriptedModel(() => ({ json: { summary: 'short' } }))
  const jobs = createJobs({ memory, client: llm, steps: { notify: async (note) => void notes.push(note.message) }, now: () => time })
  return { jobs, llm, notes, pass: (hours: number) => void (time += hours * 3_600_000) }
}

describe('scheduled steps', () => {
  it('runs a saved job when it is due, and not before', async () => {
    const { jobs, notes, pass } = setup()
    expect(await jobs.save(JOB)).toMatchObject({ ok: true })
    await jobs.setOn('watch', true)
    expect((await jobs.tick()).runs).toEqual([])
    pass(1)
    expect((await jobs.tick()).runs).toMatchObject([{ state: 'done', trigger: 'schedule' }])
    expect(notes).toEqual(['done'])
  })

  it('refuses a job it could not run', async () => {
    const { jobs } = setup()
    expect(await jobs.save({ ...JOB, steps: [] })).toEqual({ ok: false, problems: ['it has no step'] })
    expect(await jobs.list()).toEqual([])
  })

  it('imports a job switched off', async () => {
    const { jobs } = setup()
    await jobs.save(JOB)
    await jobs.setOn('watch', true)
    const copy = setup().jobs
    expect((await copy.importJobs(await jobs.exportJobs())).added).toMatchObject([{ id: 'watch', on: false }])
  })
})
`

/** The files of a design's `scheduled_steps`; none for a design without. */
export function scheduledStepsFiles(d: AppDesign, header: string): SectionFile[] {
  const s = d.scheduled_steps
  if (!s) return []
  // The generated test runs a job that needs no web: it needs `notify`, after a model step where the design offers one.
  const offered = new Set<string>(s.steps)
  const steps = [
    ...(offered.has('ask_model') ? [{ id: 'ask', type: 'ask_model', config: { task: 'summarise', instructions: 'Summarise.' } }] : []),
    { id: 'tell', type: 'notify', config: { message: 'done' } },
  ]
  const test = assemble(header, TEST.trim().replace('steps: STEPS,', 'steps: ' + lit(steps) + ',') + '\n', [
    value('../src/scheduled-steps.js', 'createJobs'), type('../src/scheduled-steps.js', 'Job'), value(RT, 'InMemoryAdapter'), value(KIT, 'scriptedModel'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'),
  ])
  return [{ path: 'src/scheduled-steps.ts', content: moduleFile(s, header) }, ...(offered.has('notify') ? [{ path: 'test/scheduled-steps.test.ts', content: test }] : [])]
}

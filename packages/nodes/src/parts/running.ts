// Jobs, their log and progress, settings, identity and running over a list.
import { anything, closed, code, effects, list, never, note, num, obj, oneOf, optional, part, port, reports, RUNTIME, str } from './schema'

const jobRecord = obj({ at: str, kind: str, outcome: oneOf('done', 'stopped', 'failed'), ms: num, usd: num, calls: num })
const plan = obj({ steps: list(str) }, ['steps'])
const line = obj({ text: str, tone: oneOf('good', 'warn', 'bad') }, ['text', 'tone'])
const records = list(jobRecord)

export const runningParts = [
  part({
    id: 'parts.job',
    description: 'Runs work as a job with progress, soft and hard stop, cost and time, and notices a job that never ended.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createJobRunner'], types: ['Job', 'JobRunner', 'JobContext', 'JobEvent', 'JobProgress', 'JobOutcome', 'InterruptedJob'] },
    operations: [
      { export: 'createJobRunner', description: 'The runner.', input: obj(), code: [optional('clock', 'Time in milliseconds.'), optional('spend', 'A spend meter, for the cost of a job.'), optional('activity', 'Where ends are recorded.', 'ActivityLog'), optional('pending', '{ store: SettingsStore, key } for noticing interrupted jobs.')], returns: 'JobRunner' },
      { export: 'createJobRunner', method: 'start', description: 'Start a job.', input: obj({ kind: str, label: str, onHardStop: oneOf('abandon', 'wait') }, ['kind']), code: [code('work', 'The job, given a JobContext.')], returns: 'Job' },
      { export: 'createJobRunner', method: 'interrupted', description: 'A job that started and never ended.', input: obj(), code: [], output: obj({ kind: str, label: str, startedAt: str }), returns: 'InterruptedJob' },
      { export: 'createJobRunner', method: 'clearInterrupted', description: 'Forget it.', input: obj(), code: [] },
    ],
    ports: [port('pending', 'SettingsStore', 'Its `store` holds the marker of a running job.', { required: false })],
    effects: effects('reversible', ['a marker of running jobs, with the label; the activity log']),
    failure: reports('A job never rejects: its outcome is done, stopped or failed. A failed record never fails the job.', ['stopped', 'failed']),
    limits: 'The work is code, with whatever effects it has. Resuming work is not covered.',
    docs: note('Job with progress and stop'),
  }),
  part({
    id: 'parts.activity_log',
    description: 'A record of jobs without content (kind, end, time, cost), its summary and the usual duration.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createActivityLog', 'summarizeActivity', 'activityReport', 'typicalMs', 'usuallyText', 'addRecord', 'isJobRecord', 'MAX_ACTIVITY_RECORDS', 'MIN_RUNS_FOR_TYPICAL'], types: ['ActivityLog', 'JobRecord', 'JobEnd', 'KindSummary', 'ActivitySummary'] },
    operations: [
      { export: 'createActivityLog', description: 'The log under one settings key.', input: obj({ key: str }, ['key']), code: [code('store', 'Where it is kept.', 'SettingsStore')], returns: 'ActivityLog' },
      { export: 'summarizeActivity', description: 'Counts per kind.', input: obj({ records }, ['records']), code: [], output: obj({ jobs: num, firstAt: str, lastAt: str, days: num, usd: num, doneRate: num, kinds: list(obj()) }), returns: 'ActivitySummary' },
      { export: 'activityReport', description: 'The summary as text.', input: obj({ s: obj() }, ['s']), code: [], output: str },
      { export: 'typicalMs', description: 'Median time of a kind.', input: obj({ records, kind: str }, ['records', 'kind']), code: [], output: num },
      { export: 'usuallyText', description: 'The time as a phrase.', input: obj({ ms: num }), code: [], output: str },
    ],
    ports: [port('store', 'SettingsStore', 'Where the log is kept.')],
    effects: effects('reversible', ['the log under one settings key']),
    failure: { behaviour: 'open', description: 'A failed read gives an empty list; a failed write is dropped.', statuses: [], throws: [] },
    docs: note('Job with progress and stop'),
  }),
  part({
    id: 'parts.work_progress',
    description: 'What to show while a job runs: a checklist, the running time and the newest results.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['checklistAt', 'stageSentence', 'elapsedText', 'recentResults'], types: ['WorkPlan', 'ChecklistItem', 'StepState', 'ResultLine', 'ResultTone'] },
    operations: [
      { export: 'checklistAt', description: 'The checklist.', input: obj({ plan, current: num }, ['plan', 'current']), code: [], output: list(obj({ text: str, state: oneOf('done', 'current', 'waiting') })) },
      { export: 'stageSentence', description: 'The current stage.', input: obj({ plan, current: num }, ['plan', 'current']), code: [], output: str },
      { export: 'elapsedText', description: 'A running time.', input: obj({ ms: num, after: num }, ['ms']), code: [], output: str },
      { export: 'recentResults', description: 'The newest lines.', input: obj({ lines: list(line), line, keep: num }, ['lines', 'line']), code: [], output: list(line) },
    ],
    failure: never(),
    docs: note('Job with progress and stop'),
  }),
  part({
    id: 'parts.settings_store',
    description: 'Small saved values by key; the in-memory store.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createMemorySettingsStore'], types: ['SettingsStore'] },
    operations: [{ export: 'createMemorySettingsStore', description: 'A store that lives as long as the object.', input: obj(), code: [], returns: 'SettingsStore' }],
    failure: never(),
    limits: 'In memory only: a persistent store is the app\'s to supply (on Node, parts.file_settings_store), so totals kept in this one reset on restart.',
    docs: note('Settings store'),
  }),
  part({
    id: 'parts.settings_table',
    description: "An app's settings as one table: precedence, environment variables, parsing, checks and a listing with secrets masked.",
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['defineSettings', 'SettingError', 'formatChoices', 'parseSettingList'], types: ['Settings', 'SettingDef', 'SettingType', 'SettingSurface', 'SettingEnvContext', 'SettingsRule', 'ConfigStore'] },
    operations: [
      { export: 'defineSettings', description: 'The settings of a table.', input: obj({ table: obj() }, ['table']), code: [optional('rules', 'Checks over a whole configuration.')], returns: 'Settings' },
      { export: 'defineSettings', method: 'fromEnv', description: 'Read environment variables.', input: obj({ env: obj(), surface: oneOf('cli', 'build') }, ['env', 'surface']), code: [], output: obj({ values: obj(), warnings: list(str) }) },
      { export: 'defineSettings', method: 'resolve', description: 'override > persisted > default.', input: obj({ persisted: obj(), overrides: obj() }), code: [], output: obj({ config: obj(), overridden: anything }) },
      { export: 'defineSettings', method: 'parse', description: 'A typed-in value.', input: obj({ key: str, raw: str }, ['key', 'raw']), code: [], output: anything },
      { export: 'defineSettings', method: 'invalid', description: 'Positive settings that are not.', input: obj({ config: obj(), surface: str, keys: list(str) }, ['config']), code: [], output: list(str) },
      { export: 'defineSettings', method: 'validate', description: 'Check a patched configuration.', input: obj({ patch: obj(), existing: obj() }, ['patch', 'existing']), code: [] },
      { export: 'defineSettings', method: 'format', description: 'List with secrets masked.', input: obj({ config: obj(), overridden: anything }, ['config', 'overridden']), code: [], output: str },
    ],
    failure: closed('parse and validate throw SettingError. A bad environment value is ignored with a warning; an unclear boolean is off.', ['SettingError']),
    limits: 'A table may hold functions (fromEnv, format) and rules, which data cannot. No I/O: storage is a ConfigStore the app calls.',
    docs: note('App identity and settings table'),
  }),
  part({
    id: 'parts.app_identity',
    description: "Who an app is, as data: id, name, version, environment prefix and earlier storage names.",
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: [], types: ['AppIdentity'] },
    operations: [],
    failure: never('A type only.'),
    docs: note('App identity and settings table'),
  }),
  part({
    id: 'parts.map_list',
    description: 'Runs a function over a list with bounded concurrency, per-item failure, stop, budget and partial results.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['mapList', 'mapLimit'], types: ['ItemOutcome', 'MapListStatus', 'MapItemContext', 'MapBudget', 'MapListOptions', 'MapListResult'] },
    operations: [
      { export: 'mapList', description: 'Map with partial results.', input: obj({ items: list(anything), concurrency: num, onItemError: oneOf('continue', 'throw') }, ['items']), code: [code('fn', 'The work on one item.'), optional('signal', 'Hard stop.'), optional('shouldStop', 'Soft stop.'), optional('budget', 'A budget to run within.', 'MapBudget'), optional('onSettled', 'After each item.'), optional('progress', 'Count events.')], output: obj({ outcomes: list(obj()), status: oneOf('complete', 'aborted', 'stopped', 'budget_exhausted'), budget: anything }), returns: 'MapListResult' },
      { export: 'mapLimit', description: 'Bounded map; the first throw rejects.', input: obj({ items: list(anything), limit: num }, ['items', 'limit']), code: [code('fn', 'The work on one item.')] },
    ],
    failure: reports('A throwing item is recorded as failed, unless onItemError is `throw`.', ['aborted', 'stopped', 'budget_exhausted', 'failed', 'abandoned', 'not_started']),
    limits: "The effects are those of the work function.",
  }),
]

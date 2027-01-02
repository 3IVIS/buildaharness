// The Run panel's logic without a screen: it holds one app of a template in this tab (its files, its settings, the key for the
// session), starts actions, follows their events as a trace, and hands the approvals to the person. The screen only renders
// `state` and calls these methods. The key lives in a session holder and goes to the model client alone: it is not in `state`,
// not in the trace and not in a store.
import { progressText, type AppEvent, type AppOutcome, type Decision, type FsBackend, type ILLMClient, type SettingsStore } from '@buildaharness/runtime'
import { createSessionKeyHolder, exportFiles, openIdbFsBackend, writeUploadedFiles, type BrowserFs, type SessionKeyHolder, type UploadedFile } from '@buildaharness/runtime/browser'
import type { AppSession } from '@buildaharness/runtime/app'
import { packProject, projectFromDesign, type AppManifest } from '@buildaharness/project'
import partsFile from '@buildaharness/nodes/parts.json'

/** What a template's generated `browser.ts` gives (see packages/app-generator, `--target browser`). */
export interface BrowserAppFactory {
  createBrowserApp(options: { values?: Record<string, unknown>; apiKey?: string; client?: ILLMClient; fs?: FsBackend; settings?: SettingsStore; dbName?: string }): Promise<{ app: RunnableApp; fs: FsBackend; folders: Record<string, string> }>
}

export interface RunnableApp {
  session: AppSession
  model?(): Promise<{ meter: { spentUsd(): number } }>
}

export interface CaseResult { name: string; ok: boolean; problems: string[] }

export interface RunTemplate {
  id: string
  title: string
  /** One sentence in plain words: what the app does and what it will not do. */
  blurb?: string
  manifest: AppManifest
  load(): Promise<BrowserAppFactory>
  /** The result of an action as lines of text (the generated render functions). */
  lines?(action: string, result: unknown): string[]
  /** Runs behaviour cases against the app in this page (a scripted model, in-memory files): no key, no network, nothing kept. */
  runCases?(files: readonly { name: string; text: string }[]): Promise<CaseResult[]>
  /** The generated source of the app, for reading: the same project, as code. */
  sources?(): Promise<{ path: string; text: string }[]>
  /** What a project made from the template holds: its design file and its cases. */
  project?: { design: unknown; cases: { name: string; text: string }[] }
}

export interface TraceLine {
  n: number
  kind: 'start' | 'progress' | 'note' | 'decision' | 'done' | 'failed' | 'stopped'
  text: string
  tone?: 'good' | 'warn' | 'bad'
}

export interface RunState {
  /** `ready`: nothing running. `running`: an action is. */
  phase: 'loading' | 'ready' | 'running'
  documents: { path: string; size: number }[]
  skipped: { name: string; reason: string }[]
  trace: TraceLine[]
  /** What waits for the person. */
  decisions: Decision[]
  result: string[]
  spend: { spentUsd: number; capUsd: number | undefined }
  keyPresent: boolean
  /** Whether the files are kept across a reload. */
  persistent: boolean
  /** The values of the settings a person may change here: the backend and the cap. Never the key. */
  values: Record<string, unknown>
  error?: string
}

export interface RunControllerOptions {
  /** Where files live; default IndexedDB, one database per template. */
  fs?: BrowserFs
  settings?: SettingsStore
  /** A model client of your own (a scripted one in a test); the configured backend is used when absent. */
  client?: ILLMClient
  keys?: SessionKeyHolder
  /** A database name, so two projects of a template stay apart. */
  dbName?: string
}

export interface RunController {
  state(): RunState
  subscribe(listener: (state: RunState) => void): () => void
  /** Open the files and build the app. */
  init(): Promise<void>
  setKey(key: string): Promise<void>
  clearKey(): Promise<void>
  /** The key holder was changed elsewhere (the Model key popup, Build): take the key it holds now. */
  refreshKey(): Promise<void>
  /** What a project held: the provider and the cap, when the template allows them. Anything else in it is ignored. */
  applyProjectSettings(settings: { model?: { backend?: string }; limits?: { spendCapUsd?: number } }): Promise<void>
  /** A setting a person may change (the backend, the cap). The key has `setKey`. */
  setValue(key: string, value: unknown): Promise<void>
  addFiles(files: ArrayLike<UploadedFile>): Promise<void>
  removeAllDocuments(): Promise<void>
  /** Resolves when the action ended (done, stopped or failed). Waiting decisions stay open. */
  start(action: string, input?: unknown): Promise<AppOutcome<unknown>>
  decide(decisionId: string, choice: 'approve' | 'decline', items?: string[]): Promise<AppOutcome<unknown> | undefined>
  /** Stops the action that is running, where the app can. */
  stop(): void
  /** The files of the documents folder, for a download. */
  exportDocuments(): Promise<{ path: string; text: string }[]>
  /** The template as a portable project (a .bah): its design and cases, and the non-secret choices made here (the provider, the cap). Never the key, never the documents. */
  exportProject(): { ok: true; bytes: Uint8Array; fileName: string } | { ok: false; message: string }
}

const camel = (s: string): string => s.replace(/[-_ ]+(.)/g, (_m, c: string) => c.toUpperCase())

export function createRunController(template: RunTemplate, options: RunControllerOptions = {}): RunController {
  const manifest = template.manifest
  const keys = options.keys ?? createSessionKeyHolder()
  const listeners = new Set<(s: RunState) => void>()
  const backendKey = manifest.model?.backendSetting
  const capKey = manifest.model?.capSetting
  let factory: BrowserAppFactory | undefined
  let fs: BrowserFs | undefined
  let starting: Promise<void> = Promise.resolve()
  let started = false
  let current: { app: RunnableApp; folders: Record<string, string> } | undefined
  let step = 0
  let running: { stop?(how: 'hard'): void } | undefined
  let s: RunState = {
    phase: 'loading',
    documents: [],
    skipped: [],
    trace: [],
    decisions: [],
    result: [],
    spend: { spentUsd: 0, capUsd: undefined },
    keyPresent: false,
    persistent: false,
    values: Object.fromEntries(manifest.settings.filter((x) => x.role === 'model_backend' || x.role === 'spend_cap').map((x) => [x.key, x.default])),
  }
  const set = (patch: Partial<RunState>): void => {
    s = { ...s, ...patch }
    for (const l of listeners) l(s)
  }
  const line = (kind: TraceLine['kind'], text: string, tone?: TraceLine['tone']): void => set({ trace: [...s.trace, { n: ++step, kind, text, ...(tone ? { tone } : {}) }] })
  const folder = (): string => Object.values(current?.folders ?? {})[0] ?? '/docs'
  const documents = (): RunState['documents'] => (fs ? fs.list().filter((f) => f.path.startsWith(`${folder()}/`)).map((f) => ({ path: f.path.slice(folder().length + 1), size: f.size })) : [])

  async function build(): Promise<void> {
    if (!factory || !fs) return
    const made = await factory.createBrowserApp({ values: s.values, apiKey: keys.get(), client: options.client, fs, settings: options.settings, dbName: options.dbName })
    current = { app: made.app, folders: made.folders }
    set({ keyPresent: keys.present, documents: documents() })
    await spend()
  }
  async function spend(): Promise<void> {
    const cap = typeof s.values[capKey ?? ''] === 'number' ? (s.values[capKey!] as number) : undefined
    try {
      const m = await current?.app.model?.()
      set({ spend: { spentUsd: m ? m.meter.spentUsd() : 0, capUsd: cap } })
    } catch {
      set({ spend: { spentUsd: 0, capUsd: cap } })
    }
  }

  function follow(job: { subscribe(l: (e: AppEvent) => void): unknown; done: Promise<AppOutcome<unknown>>; stop?(how: 'soft' | 'hard'): void }, label: string): Promise<AppOutcome<unknown>> {
    running = job
    line('start', label)
    job.subscribe((e) => {
      if (e.kind === 'count' || e.kind === 'stage') line('progress', progressText(e))
      else if (e.kind === 'note') line('note', e.text, e.tone)
      else if (e.kind === 'decision') {
        line('decision', e.request.summary, 'warn')
        set({ decisions: [...s.decisions.filter((d) => d.id !== e.request.id), e.request] })
      } else if (e.kind === 'failed') line('failed', e.message, 'bad')
      else if (e.kind === 'stopped') line('stopped', 'The action was stopped.')
    })
    return job.done.then(async (outcome) => {
      if (outcome.status === 'done') {
        line('done', 'Finished', 'good')
        const action = label.split(' ')[0] ?? ''
        set({ result: template.lines?.(action, outcome.result) ?? [JSON.stringify(outcome.result, null, 2)] })
      }
      set({ phase: 'ready', documents: documents() })
      await spend()
      return outcome
    })
  }

  return {
    state: () => s,
    subscribe(l) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    init() {
      // Started once, however many views ask (the notice above the canvas and the Run popup share one controller).
      if (started) return starting
      started = true
      // Remembered, so a file added while the app is still starting is held until it is ready instead of being dropped.
      starting = (async () => {
        try {
          factory = await template.load()
          fs = options.fs ?? (await openIdbFsBackend({ dbName: options.dbName ?? `bah-run-${template.id}` }))
          set({ persistent: fs.persistent })
          await build()
          set({ phase: 'ready' })
        } catch (e) {
          set({ phase: 'ready', error: e instanceof Error ? e.message : String(e) })
        }
      })()
      return starting
    },
    async refreshKey() {
      await starting
      if (current && keys.present !== s.keyPresent) await build()
    },
    async setKey(key) {
      keys.set(key)
      await build()
    },
    async clearKey() {
      keys.clear()
      await build()
    },
    async setValue(key, value) {
      if (key !== backendKey && key !== capKey) throw new Error(`${key} is not a setting the Run panel changes`)
      set({ values: { ...s.values, [key]: value } })
      await build()
    },
    async applyProjectSettings(settings) {
      const choices = manifest.settings.find((x) => x.key === backendKey)?.choices ?? []
      const next = { ...s.values }
      if (backendKey && settings.model?.backend && choices.includes(settings.model.backend)) next[backendKey] = settings.model.backend
      if (capKey && typeof settings.limits?.spendCapUsd === 'number' && settings.limits.spendCapUsd > 0) next[capKey] = settings.limits.spendCapUsd
      set({ values: next })
      await build()
    },
    async addFiles(files) {
      await starting
      if (!fs || !current) return
      const limits = manifest.folders[0]
      const r = await writeUploadedFiles(fs, folder(), files, { extensions: limits?.extensions, maxFileBytes: limits?.maxFileBytes, maxFiles: limits?.maxFiles })
      set({ documents: documents(), skipped: r.skipped })
    },
    async removeAllDocuments() {
      if (!fs) return
      for (const d of documents()) await fs.removeFile(`${folder()}/${d.path}`)
      set({ documents: documents(), skipped: [], result: [] })
    },
    async start(action, input) {
      if (!current) throw new Error('The app is not ready.')
      set({ phase: 'running', result: [], error: undefined })
      return follow(current.app.session.start(action, input), action)
    },
    async decide(decisionId, choice, items) {
      if (!current) return undefined
      const decision = s.decisions.find((d) => d.id === decisionId)
      if (!decision) return undefined
      set({ decisions: s.decisions.filter((d) => d.id !== decisionId), phase: 'running' })
      return follow(current.app.session.resolve(decisionId, { choice, fingerprint: decision.fingerprint, ...(items ? { items } : {}) }), `${choice} ${decision.summary}`)
    },
    stop() { running?.stop?.('hard') },
    async exportDocuments() {
      return fs ? exportFiles(fs, folder()) : []
    },
    exportProject() {
      if (!template.project) return { ok: false, message: 'This template has no project to export.' }
      const files = projectFromDesign(template.project.design, { cases: template.project.cases, id: template.id, audience: 'public', environments: ['browser', 'local'] })
      const backend = backendKey ? s.values[backendKey] : undefined
      const cap = capKey ? s.values[capKey] : undefined
      const settings = JSON.parse(typeof files['settings.json'] === 'string' ? files['settings.json'] : '{}') as { model?: { backend?: string }; limits?: { spendCapUsd?: number } }
      if (typeof backend === 'string' && backend) settings.model = { ...settings.model, backend }
      if (typeof cap === 'number' && cap > 0) settings.limits = { ...settings.limits, spendCapUsd: cap }
      if (Object.keys(settings).length) files['settings.json'] = `${JSON.stringify(settings, null, 2)}\n`
      const packed = packProject(files, { catalogue: partsFile as never })
      return packed.ok ? { ok: true, bytes: packed.bytes, fileName: `${template.id}.bah` } : { ok: false, message: packed.issues.map((i) => `${i.path}: ${i.message}`).join('; ') }
    },
  }
}

export { camel as actionFunctionName }

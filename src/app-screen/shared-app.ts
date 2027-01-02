// An app opened from its design. The design reader runs it inside a locked box (box/); the page (this file) holds the key and
// the files, picks the provider and model, and counts the money. The design can set none of those; it can lower the spending
// cap and never raise it.
import partsFile from '@buildaharness/nodes/parts.json'
import { readDesign } from '@buildaharness/app-generator/reader'
import { sha256Hex } from '@buildaharness/app-generator/sha256'
import { appManifest, type AppManifest } from '@buildaharness/project'
import {
  AppActionError, canonicalJson, createCapMeter, createCappedClient, createModelClient, defaultModelForBackend,
  type AppSession, type FsBackend, type ILLMClient, type SettingsStore,
} from '@buildaharness/runtime'
import { createLocalSettingsStore, openIdbFsBackend } from '@buildaharness/runtime/browser'
import type { RunTemplate } from './run-controller'
import type { LimitedProvider } from './key-limit'
import { openFrame } from './box/frame'
import { openBox, type BoxedApp } from './box/host'
import type { Port } from './box/protocol'
import { t } from './messages'

export const PROVIDERS: LimitedProvider[] = ['openrouter', 'deepseek']
/** The spending cap to start with, and the most model calls one run may make. */
export const DEFAULT_CAP_USD = 1
export const CALLS_PER_RUN = 60

type Obj = Record<string, any>

export interface SharedApp {
  template: RunTemplate
  design: Obj
  /** Every kept answer, by record name and file. */
  records(): Promise<Record<string, unknown>>
  /** Forgets what the app kept about the files: its answers and its list of moves. */
  forget(): Promise<void>
}

/** Throws `ReaderError` when the design is not one a shared app can be. */
export function sharedApp(input: unknown, options: { client?: ILLMClient; store?: SettingsStore; /** Where the box runs; the default is a sandboxed frame. */ port?: () => Port } = {}): SharedApp {
  const catalogue = partsFile as never
  let records: () => Promise<Record<string, unknown>> = async () => ({})
  // checked once here, so a refused design never reaches a screen
  const design = readDesign(input, catalogue, { fs: { stat: async () => undefined, rename: async () => undefined } as never, folders: Object.fromEntries(Object.keys(((input as Obj)?.ports ?? {})).map((p) => [p, '/docs'])), dataDir: '/data' }).design as unknown as Obj

  const manifest: AppManifest = appManifest(design, catalogue)
  const capKey = manifest.model?.capSetting
  const backendKey = manifest.model?.backendSetting
  const ownCap = Number(design.settings?.[capKey ?? '']?.default) || DEFAULT_CAP_USD
  const ceiling = Math.min(ownCap, DEFAULT_CAP_USD)
  manifest.settings = manifest.settings.map((s) =>
    s.role === 'model_backend' ? { ...s, choices: PROVIDERS.filter((p) => s.choices?.includes(p)), default: PROVIDERS.find((p) => s.choices?.includes(p)) }
      : s.role === 'spend_cap' ? { ...s, default: ceiling } : s)

  const ports = Object.keys(design.ports ?? {})
  const folders = Object.fromEntries(ports.map((p) => [p, ports.length === 1 ? '/docs' : `/docs/${p}`]))
  const reports = reportFiles(design, folders)
  const maxMoves = Math.max(0, ...Object.values((design.decisions ?? {}) as Obj).map((d: Obj) => Number(d.maxMoves) || 0))

  const canUndo = Object.values((design.decisions ?? {}) as Obj).some((d: Obj) => d.operation === 'undo')
  // what this app keeps is named by everything in its design, so another design cannot open it by taking its name
  const id = `${design.identity.id}-${sha256Hex(canonicalJson(input)).slice(0, 16)}`

  // one box for the app; what it may use (the files, the key, the cap) is whatever the page holds at that moment
  let boxed: Promise<BoxedApp> | undefined
  let held: { fs: FsBackend; client: () => Promise<ILLMClient> }
  let calls = 0

  const template: RunTemplate = {
    id,
    title: String(design.identity.name).slice(0, 80),
    manifest,
    async load() {
      return {
        async createBrowserApp({ values = {}, apiKey, fs: given, settings }) {
          const fs = given ?? (await openIdbFsBackend({ dbName: `bah-app-${id}` }))
          const store = options.store ?? settings ?? createLocalSettingsStore(`bah.app.${id}.`)
          for (const folder of Object.values(folders)) await fs.mkdir(folder)

          const chosen = values[backendKey ?? ''] as LimitedProvider
          const backend = PROVIDERS.includes(chosen) ? chosen : 'openrouter'
          const meter = await createCapMeter(store, { backend, model: defaultModelForBackend(backend) }, { keys: { total: 'spent-usd', byType: 'spent-by-type' } })
          const asked = Number(values[capKey ?? ''])
          const cap = Number.isFinite(asked) && asked >= 0 ? asked : ceiling

          const inner = options.client ?? (apiKey ? createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined }) : undefined)
          let capped: ILLMClient | undefined
          const client = async (): Promise<ILLMClient> => {
            if (!inner) throw new AppActionError(t('connectFirst'))
            if (!capped) {
              const limited = createCappedClient(inner, meter, { getCapUsd: () => cap })
              capped = new Proxy(limited, {
                get(target, property, receiver) {
                  const value = Reflect.get(target, property, receiver) as unknown
                  if (typeof value !== 'function' || !String(property).startsWith('call')) return value
                  return (...args: unknown[]) => {
                    if (++calls > CALLS_PER_RUN) throw new AppActionError(t('tooManyCalls', { limit: CALLS_PER_RUN }))
                    return (value as (...a: unknown[]) => unknown).apply(target, args)
                  }
                },
              })
            }
            return capped
          }
          held = { fs, client }
          boxed ??= openBox(options.port ?? openFrame, {
            design,
            folders,
            dataDir: '/data',
            maxMoves,
            canUndo,
            rules: () => ({ fs: held.fs, folders: Object.values(folders), dataDir: '/data', reports, client: held.client }),
            onStart: () => { calls = 0 },
          })
          const box = await boxed
          records = () => box.records()
          return { app: { session: box.session as AppSession, model: async () => ({ meter }) }, fs, folders }
        },
      }
    },
  }
  const clear = async (fs: FsBackend, dir: string): Promise<void> => {
    for (const name of await fs.readDir(dir)) {
      const path = `${dir}/${name}`
      if ((await fs.stat?.(path))?.isDirectory) await clear(fs, path)
      else await fs.removeFile(path)
    }
  }
  return { template, design, records: () => records(), forget: async () => { if (held) await clear(held.fs, '/data') } }
}

/** The report files the design writes: its plain file name, in the folder the design's setting names. */
function reportFiles(design: Obj, folders: Record<string, string>): string[] {
  const found: string[] = []
  for (const action of Object.values(design.actions as Obj) as Obj[]) {
    for (const node of action.flow.nodes as Obj[]) {
      if (node.node_id !== 'parts.report_file') continue
      const port = Object.entries(design.ports as Obj).find(([, p]) => (p as Obj).root_setting === node.config.folder_setting)![0]
      found.push(`${folders[port]}/${design.settings[node.config.file_setting].default as string}`)
    }
  }
  return found
}

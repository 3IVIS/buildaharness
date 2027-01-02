// An app opened from its design: the design reader does the work, and the page (this file) holds the key, picks the provider
// and model, and counts the money. The design can set none of those; it can lower the spending cap and never raise it.
import partsFile from '@buildaharness/nodes/parts.json'
import { readDesign } from '@buildaharness/app-generator/reader'
import { appManifest, type AppManifest } from '@buildaharness/project'
import {
  AppActionError, createCapMeter, createCappedClient, createModelClient, defaultModelForBackend,
  type ILLMClient, type SettingsStore,
} from '@buildaharness/runtime'
import { createLocalSettingsStore, openIdbFsBackend } from '@buildaharness/runtime/browser'
import type { RunTemplate } from './run-controller'
import type { LimitedProvider } from './key-limit'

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
}

/** Throws `ReaderError` when the design is not one a shared app can be. */
export function sharedApp(input: unknown, options: { client?: ILLMClient; store?: SettingsStore } = {}): SharedApp {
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

  const template: RunTemplate = {
    id: String(design.identity.id),
    title: String(design.identity.name),
    manifest,
    async load() {
      return {
        async createBrowserApp({ values = {}, apiKey, fs: given, settings }) {
          const fs = given ?? (await openIdbFsBackend({ dbName: `bah-app-${design.identity.id}` }))
          const store = options.store ?? settings ?? createLocalSettingsStore(`bah.app.${design.identity.id}.`)
          const ports = Object.keys(design.ports ?? {})
          const folders = Object.fromEntries(ports.map((p) => [p, ports.length === 1 ? '/docs' : `/docs/${p}`]))
          for (const folder of Object.values(folders)) await fs.mkdir(folder)

          const chosen = values[backendKey ?? ''] as LimitedProvider
          const backend = PROVIDERS.includes(chosen) ? chosen : 'openrouter'
          const meter = await createCapMeter(store, { backend, model: defaultModelForBackend(backend) }, { keys: { total: 'spent-usd', byType: 'spent-by-type' } })
          const asked = Number(values[capKey ?? ''])
          const cap = Number.isFinite(asked) && asked >= 0 ? asked : ceiling

          let calls = 0
          const inner = options.client ?? (apiKey ? createModelClient({ backend, apiKey, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined }) : undefined)
          let capped: ILLMClient | undefined
          const client = async (): Promise<ILLMClient> => {
            if (!inner) throw new AppActionError('Connect a model first (step 1).')
            if (!capped) {
              const limited = createCappedClient(inner, meter, { getCapUsd: () => cap })
              capped = new Proxy(limited, {
                get(target, property, receiver) {
                  const value = Reflect.get(target, property, receiver) as unknown
                  if (typeof value !== 'function' || !String(property).startsWith('call')) return value
                  return (...args: unknown[]) => {
                    if (++calls > CALLS_PER_RUN) throw new AppActionError(`This run stopped after ${CALLS_PER_RUN} calls to the model.`)
                    return (value as (...a: unknown[]) => unknown).apply(target, args)
                  }
                },
              })
            }
            return capped
          }
          const app = readDesign(design, catalogue, { fs, folders, dataDir: '/data', client })
          records = () => app.records()
          const session = { ...app.session, start: (...args: Parameters<typeof app.session.start>) => ((calls = 0), app.session.start(...args)) }
          return { app: { session, model: async () => ({ meter }) }, fs, folders }
        },
      }
    },
  }
  return { template, design, records: () => records() }
}

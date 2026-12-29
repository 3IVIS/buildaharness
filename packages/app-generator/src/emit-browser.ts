// The browser entry of a generated project (--target browser | both): core.ts (everything that needs no Node), browser.ts
// (the app on the browser's ports) and a test that holds both free of Node. There is no UI here: the Studio's Run panel is the screen.
import type { Model } from './model.js'
import { Lines, importsUsed, prop, str, type ImportCandidate } from './text.js'

const RUNTIME = '@buildaharness/runtime'

const finish = (header: string, code: string, candidates: ImportCandidate[]): string => {
  const imports = importsUsed(code, candidates).render()
  return `${header}\n\n${imports ? `${imports}\n\n` : ''}${code}\n`
}

/** What a page or another package imports: the app, its identity and settings, its ports and limits, and nothing that needs Node. */
export function coreFile(m: Model, header: string): string {
  const recordOps = Object.keys(m.d.record_ops ?? {}).length ? "export { createAppRecordOps, recordOpsTable, type RecordOpsContext } from './record-ops.js'\n" : ''
  const features = m.hasFeatures ? "export { FEATURES, featureBudget, featureMode, featureOn, loadFeatureSet, type FeatureId, type FeatureSet } from './features.js'\n" : ''
  const ports = [...m.ports.values()].map((p) => `${p.limits}, ${p.rootFn}, ${p.folderFn}`).join(', ')
  return `${header}\n\nexport { createApp, type App } from './app.js'\n${features}export { IDENTITY } from './identity.js'\nexport { settings, type Config } from './settings.js'\nexport { dataAdapter, ${ports ? `${ports}, ` : ''}type Platform } from './ports.js'\n${recordOps}`
}

/** `createBrowserApp`: the app on IndexedDB files, localStorage settings and the key a page holds for the tab. */
export function browserFile(m: Model, header: string): string {
  const d = m.d
  const model = d.model
  const code = new Lines()
  const ports = [...m.ports.values()]
  code.push('/** Where the tab keeps the documents it was given, and the app\'s own records. */', "export const DOCS_ROOT = '/docs'", "export const DATA_DIR = '/data'")
  code.blank()
  code.block('export interface BrowserAppOptions {', () => {
    code.push('/** The settings the person chose, by their names in `settings`. The folder settings are set by `createBrowserApp`. */', 'values?: Record<string, unknown>')
    if (model) code.push('/** The model key, held by the page for this tab only. It goes to the model client and to nothing else: not to a store, not to a file. */', 'apiKey?: string')
    code.push('/** A model client of your own (a scripted one in a test, a proxy); the configured backend is used when absent. */', 'client?: ILLMClient')
    code.push("/** Where files live. Default: IndexedDB, one database per app. */", 'fs?: FsBackend', '/** Small saved values (the spending total). Default: localStorage. */', 'settings?: SettingsStore')
    code.push('/** Another database name, to keep two projects of this app apart. */', 'dbName?: string')
  })
  code.blank()
  code.block('export interface BrowserApp {', () => {
    code.push('app: App', 'fs: FsBackend', '/** The folder each of the design\'s folder ports reads, by port name: documents are written here (`writeUploadedFiles`). */', 'folders: Record<string, string>')
  })
  code.blank()
  code.push('/** The app as a page runs it. No UI, no network of its own: the model client is the only thing that calls out. */')
  code.block('export async function createBrowserApp(options: BrowserAppOptions = {}): Promise<BrowserApp> {', () => {
    code.push(`const fs = options.fs ?? (await openIdbFsBackend({ dbName: options.dbName ?? ${str(`bah-${d.identity.id}`)} }))`)
    code.push(`const store = options.settings ?? createLocalSettingsStore(${str(`bah.${d.identity.id}.`)})`)
    code.push('const folders: Record<string, string> = {}')
    const single = ports.length === 1
    code.block('const values: Record<string, unknown> = {', () => {
      code.push('...options.values,')
      for (const p of ports) code.push(`${prop(p.port.root_setting)}: ${single ? 'DOCS_ROOT' : `\`\${DOCS_ROOT}/${p.name}\``},`)
      if (model) code.push(`...(options.apiKey ? { ${prop(model.key_setting)}: options.apiKey } : {}),`)
    }, '}')
    for (const p of ports) code.push(`folders[${str(p.name)}] = ${single ? 'DOCS_ROOT' : `\`\${DOCS_ROOT}/${p.name}\``}`)
    code.push('const { config } = settings.resolve(values as Partial<Config>)')
    if (ports.length) code.push(`for (const folder of Object.values(folders)) await fs.mkdir(folder)`)
    code.push(`const app = createApp(config, { fs, dataDir: DATA_DIR, settings: store${m.hasModel ? ', client: options.client' : ''} })`)
    code.push('return { app, fs, folders }')
  })
  return finish(header, code.toString(), [
    { module: RUNTIME, name: 'FsBackend', type: true },
    { module: RUNTIME, name: 'ILLMClient', type: true },
    { module: RUNTIME, name: 'SettingsStore', type: true },
    { module: `${RUNTIME}/browser`, name: 'createLocalSettingsStore' },
    { module: `${RUNTIME}/browser`, name: 'openIdbFsBackend' },
    { module: './app.js', name: 'createApp' },
    { module: './app.js', name: 'App', type: true },
    { module: './settings.js', name: 'settings' },
    { module: './settings.js', name: 'Config', type: true },
  ])
}

/** Holds the browser entry to what it promises: no Node in what a page imports, and an app that comes up. */
export function browserTestFile(m: Model, header: string, hasCases = false): string {
  const folders = [...m.ports.values()].map((p) => p.name)
  // a design of judges or record operations alone has nothing to start: its app says so with an empty list
  const acts = m.d.chat_app !== undefined || Object.keys(m.d.actions).length + Object.keys(m.d.custom_actions ?? {}).length > 0
  return `${header}

import { ${hasCases ? 'readdirSync, ' : ''}readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createBrowserApp } from '../src/browser.js'${hasCases ? "\nimport { runCases } from '../src/browser-cases.js'" : ''}

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

/** Every file reachable from an entry through relative imports. */
function closure(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen
  seen.add(entry)
  const text = readFileSync(entry, 'utf8')
  for (const m of text.matchAll(/(?:from|import)\\s+['"](\\.[^'"]+)['"]/g)) closure(resolve(dirname(entry), m[1]!.replace(/\\.js$/, '.ts')), seen)
  return seen
}

describe('the browser entry', () => {
  it('imports nothing that needs Node: no node: module and no @buildaharness/app-node, in core.ts, browser.ts or browser-cases.ts', () => {
    for (const entry of ${JSON.stringify(hasCases ? ['core.ts', 'browser.ts', 'browser-cases.ts'] : ['core.ts', 'browser.ts'])}) {
      for (const file of closure(resolve(SRC, entry))) {
        const text = readFileSync(file, 'utf8')
        expect(text, file).not.toMatch(/from ['"]node:/)
        expect(text, file).not.toMatch(/@buildaharness\\/app-node/)
      }
    }
  })

  it('comes up on in-memory files and says what it can do', async () => {
    const files = new Map<string, string>()
    const fs = {
      readTextFile: async (p: string) => files.get(p),
      writeTextFile: async (p: string, t: string) => void files.set(p, t),
      removeFile: async (p: string) => void files.delete(p),
      mkdir: async () => undefined,
      readDir: async (d: string) => [...new Set([...files.keys()].filter((k) => k.startsWith(d + '/')).map((k) => k.slice(d.length + 1).split('/')[0]!))],
      stat: async (p: string) => (files.has(p) ? { isDirectory: false, size: files.get(p)!.length } : undefined),
      rename: async (a: string, b: string) => {
        files.set(b, files.get(a)!)
        files.delete(a)
      },
    }
    const { app, folders } = await createBrowserApp({ fs, settings: { getSetting: async () => undefined, setSetting: async () => undefined } })
    expect(Object.keys(folders)).toEqual(${JSON.stringify(folders)})
    ${acts ? 'expect(app.session.describe().actions.length).toBeGreaterThan(0)' : 'expect(app.session.describe().actions).toEqual([])'}
  })${hasCases ? `

  it('runs the cases of the design the way a page does, and they all pass', async () => {
    const dir = resolve(SRC, '../cases')
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((name) => ({ name, text: readFileSync(resolve(dir, name), 'utf8') }))
    const results = await runCases(files)
    expect(results.length).toBe(files.length)
    expect(results.filter((r) => !r.ok)).toEqual([])
  })` : ''}
})
`
}

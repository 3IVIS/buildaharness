// The templates the Studio ships: the manifest of each and its generated browser app, bundled by this build (scripts/build-templates.mjs
// writes them to ./templates-generated before the build). Where none were generated the list is empty and the Run panel says so.
import type { AppManifest } from '@buildaharness/project'
import { actionFunctionName, type BrowserAppFactory, type RunTemplate } from '../app-screen/run-controller'

const manifests = import.meta.glob('./templates-generated/*/manifest.json', { eager: true, import: 'default' }) as Record<string, AppManifest & { title?: string; blurb?: string }>
const browsers = import.meta.glob('./templates-generated/*/src/browser.ts') as Record<string, () => Promise<BrowserAppFactory>>
const designs = import.meta.glob('./templates-generated/*/design.json', { eager: true, import: 'default' }) as Record<string, unknown>
const caseLists = import.meta.glob('./templates-generated/*/cases.json', { eager: true, import: 'default' }) as Record<string, { name: string; text: string }[]>
const caseRunners = import.meta.glob('./templates-generated/*/src/browser-cases.ts') as Record<string, () => Promise<{ runCases: NonNullable<RunTemplate['runCases']> }>>
const sourceFiles = import.meta.glob('./templates-generated/*/src/**/*.ts', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>
const renders = import.meta.glob('./templates-generated/*/src/render.ts') as Record<string, () => Promise<Record<string, unknown>>>

const idOf = (path: string): string => path.split('/')[2] ?? ''

let shipped: RunTemplate[] | undefined
/** The same list every time, so the views that show it share one controller per app. */
export function shippedTemplates(): RunTemplate[] {
  shipped ??= build()
  return shipped
}

function build(): RunTemplate[] {
  return Object.entries(manifests).map(([path, manifest]) => {
    const id = idOf(path)
    let render: Record<string, unknown> | undefined
    return {
      id,
      title: manifest.title ?? manifest.name,
      ...(manifest.blurb ? { blurb: manifest.blurb } : {}),
      manifest,
      project: designs[`./templates-generated/${id}/design.json`] === undefined ? undefined : { design: designs[`./templates-generated/${id}/design.json`], cases: caseLists[`./templates-generated/${id}/cases.json`] ?? [] },
      async load() {
        const load = browsers[`./templates-generated/${id}/src/browser.ts`]
        const loadRender = renders[`./templates-generated/${id}/src/render.ts`]
        if (!load) throw new Error(`The template ${id} has no browser build.`)
        render = loadRender ? await loadRender() : undefined
        return load()
      },
      runCases: caseRunners[`./templates-generated/${id}/src/browser-cases.ts`] ? async (files) => (await caseRunners[`./templates-generated/${id}/src/browser-cases.ts`]!()).runCases(files) : undefined,
      async sources() {
        const prefix = `./templates-generated/${id}/`
        const own = Object.keys(sourceFiles).filter((p) => p.startsWith(prefix)).sort()
        return Promise.all(own.map(async (p) => ({ path: p.slice(prefix.length), text: await sourceFiles[p]!() })))
      },
      lines(action, result) {
        const f = render?.[`${actionFunctionName(action)}Lines`]
        return typeof f === 'function' ? (f(result) as string[]) : [JSON.stringify(result, null, 2)]
      },
    }
  })
}

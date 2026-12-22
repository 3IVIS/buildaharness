// C8 of "Studio: the canvas is the home screen": there is one picture of an app, and it is the canvas. These checks fail if a second one
// comes back (a map component of the Studio's own), or if the whole-app view draws something the canvas package has no renderer for.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import partsFile from '@buildaharness/nodes/parts.json'
import { nodeTypes } from '../../canvas/nodes'
import { buildAppFacts, type PartSummary } from '../../studio/app-facts'
import { whatCouldGoWrong } from '../../studio/risks'
import { designToGraph } from './design-graph'

const SRC = join(__dirname, '..', '..')
const sources = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? sources(p) : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : []
})

/**
 * Files that nothing uses any more and that only a person may delete (a safety check blocked the removal in the session that retired
 * them). They are left out of the scans below so that the rule is enforced on everything else today. Delete them, then delete this list
 * and the to-do at the end.
 */
const RETIRED = ['studio/AppMapView.tsx', 'studio/app-map.ts', 'studio/StudioNav.tsx']

describe('one picture of an app: the canvas', () => {
  const files = sources(SRC).filter((f) => !RETIRED.includes(relative(SRC, f)))
  const importers = (needle: RegExp): string[] => files.filter((f) => needle.test(readFileSync(f, 'utf8'))).map((f) => relative(SRC, f))

  it('has no map component of its own: nothing imports the old map or its drawing', () => {
    expect(importers(/from ['"][^'"]*\/AppMapView['"]/)).toEqual([])
    expect(importers(/from ['"][^'"]*\/app-map['"]/)).toEqual([])
  })
  it('has no page navigation: nothing imports the old nav and its rows of tabs', () => {
    expect(importers(/from ['"][^'"]*\/StudioNav['"]/)).toEqual([])
  })
  it('draws the whole app only with the canvas package\'s own canvas', () => {
    const view = readFileSync(join(SRC, 'components/whole-app/WholeAppCanvas.tsx'), 'utf8')
    expect(view).toMatch(/from ['"]\.\.\/\.\.\/canvas\/Canvas['"]/)
    expect(view).toMatch(/<Canvas /)
    for (const own of ['<svg', 'map-box', 'map-lane', 'AppMapView']) expect(view).not.toContain(own)
  })
  it('gives every box it puts on the canvas a renderer in the canvas package', () => {
    const parts: PartSummary[] = (partsFile as unknown as { parts: { id: string; description?: string; modelCalls?: string; approval?: string }[] }).parts.map((p) => ({ id: p.id, description: p.description ?? '', modelCalls: p.modelCalls ?? '0', approval: p.approval ?? 'none' }))
    const designs = ['packages/doc-triage-reference/design/doc-triage.app.json']
    for (const file of designs) {
      const design = JSON.parse(readFileSync(join(SRC, '..', file), 'utf8'))
      const graph = designToGraph(design, buildAppFacts(design, parts, whatCouldGoWrong(design, partsFile as never)))
      const drawn = new Set(graph.nodes.map((n) => String(n.type)))
      for (const type of drawn) expect(Object.keys(nodeTypes), `no renderer for "${type}"`).toContain(type)
      expect([...drawn]).toEqual(expect.arrayContaining(['app', 'lane', 'control', 'registered_node']))
    }
  })

  it.todo('the retired files are deleted: src/studio/AppMapView.tsx, src/studio/app-map.ts, src/studio/StudioNav.tsx, src/studio/StudioNav.test.tsx, src/design/app-map.test.tsx')
})

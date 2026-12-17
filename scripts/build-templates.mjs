#!/usr/bin/env node
// Builds the Studio's template bundles (option A of docs/platform/browser-run-spike.md, section 6): for each shipped template the
// app generator writes the browser target of its design, and the Studio bundles it with its own build. A user changes settings,
// documents, the model and the cases; a changed design needs a new build. Output: src/studio/templates-generated/<id>/
// (src/, cases/, manifest.json), not committed. Needs the libraries and the generator built.
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'src/studio/templates-generated')

/** The templates the Studio ships. Document Intelligence first (plan Phase 1). */
export const TEMPLATES = [
  { id: 'doc-triage', title: 'Document Intelligence', blurb: 'Reads your documents and tells you which ones need action. It asks before it moves anything.', design: 'packages/doc-triage-reference/design/doc-triage.app.json' },
  { id: 'note-check', title: 'Note Check', blurb: 'Goes through your notes and says which are worth keeping. It only reads them.', design: 'packages/app-generator/examples/notes/design/note-check.app.json' },
  { id: 'support-triage', title: 'Support Triage', blurb: 'Reads support emails and says which are urgent, with a short reason. It never changes a file.', design: 'packages/app-generator/examples/support-triage/design/support-triage.app.json' },
]

// Where the libraries and the generator are not built (a build that only has the canvas) there are no templates, and the Studio's
// Run panel says so. Run the builds of spec, harness, runtime, nodes, app-generator and project first to have them.
const GENERATOR = join(ROOT, 'packages/app-generator/dist/index.js')
const PROJECT = join(ROOT, 'packages/project/dist/src/index.js')
if (!existsSync(GENERATOR) || !existsSync(PROJECT)) {
  await rm(OUT, { recursive: true, force: true })
  console.log('templates: the generator or the project package is not built; no template was written (the Run panel will say so).')
  process.exit(0)
}
const generator = await import(pathToFileURL(GENERATOR).href)
const project = await import(pathToFileURL(PROJECT).href)
const catalogue = createRequire(import.meta.url)(join(ROOT, 'packages/nodes/parts.json'))

await rm(OUT, { recursive: true, force: true })
const index = []
for (const t of TEMPLATES) {
  const designPath = join(ROOT, t.design)
  const { files, id } = await generator.generateFromFile(designPath, { target: 'browser' })
  for (const f of files) {
    if (!f.path.startsWith('src/') && !f.path.startsWith('cases/')) continue
    const to = join(OUT, id, f.path)
    await mkdir(dirname(to), { recursive: true })
    await writeFile(to, f.content)
  }
  const design = JSON.parse(await readFile(designPath, 'utf8'))
  // what a project made from this template holds: the design and its cases (the .bah the Run panel exports)
  await writeFile(join(OUT, id, 'design.json'), `${JSON.stringify(design, null, 2)}\n`)
  await writeFile(join(OUT, id, 'cases.json'), `${JSON.stringify(files.filter((f) => f.path.startsWith('cases/')).map((f) => ({ name: f.path.slice('cases/'.length), text: f.content })), null, 2)}\n`)
  const manifest = { title: t.title, blurb: t.blurb, ...project.appManifest(design, catalogue) }
  await writeFile(join(OUT, id, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  index.push({ id, title: t.title, files: files.length })
}
await writeFile(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
console.log(`templates: wrote ${index.map((t) => `${t.id} (${t.files} files)`).join(', ')} to ${OUT}`)

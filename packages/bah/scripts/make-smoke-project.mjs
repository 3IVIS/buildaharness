#!/usr/bin/env node
// Writes a small .bah file for the release smoke test: the document-triage reference design and its cases, packed with the built
// libraries. The release workflow then runs the standalone binary on it from an empty folder, so a binary that cannot compile
// and run an app on its own is caught before a draft release exists.
//   node packages/bah/scripts/make-smoke-project.mjs <out.bah>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packProject, projectFromDesign } from '@buildaharness/project'
import { loadPartCatalogue } from '@buildaharness/project/node'

const out = process.argv[2]
if (!out) { console.error('usage: make-smoke-project.mjs <out.bah>'); process.exit(2) }
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const ref = join(repo, 'packages/doc-triage-reference')
const design = JSON.parse(readFileSync(join(ref, 'design/doc-triage.app.json'), 'utf8'))
const cases = readdirSync(join(ref, 'cases')).filter((f) => f.endsWith('.json')).map((name) => ({ name, text: readFileSync(join(ref, 'cases', name), 'utf8') }))
const packed = packProject(projectFromDesign(design, { name: 'smoke', cases }), { catalogue: loadPartCatalogue() })
if (!packed.ok) { console.error(JSON.stringify(packed.issues)); process.exit(1) }
writeFileSync(out, packed.bytes)
console.log(`wrote ${out} (${cases.length} cases)`)

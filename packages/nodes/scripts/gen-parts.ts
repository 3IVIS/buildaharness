// Writes parts.json from the descriptions in src/parts, without a build: `npm run gen:parts -w packages/nodes`.
// scripts/part-descriptions.test.mjs (repository root) fails when the committed file is out of date.
import { writeFileSync } from 'node:fs'
import { buildPartsManifest } from '../src/parts'

writeFileSync(new URL('../parts.json', import.meta.url), `${JSON.stringify(buildPartsManifest(), null, 2)}\n`)
console.info('parts.json written')

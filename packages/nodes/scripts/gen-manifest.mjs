// Writes manifest.json from the built package. Run through `npm run gen:manifest -w packages/nodes`; a test fails when
// the committed file is out of date.
import { writeFileSync } from 'node:fs'
import { buildManifest, registry } from '../dist/index.js'

writeFileSync(new URL('../manifest.json', import.meta.url), `${JSON.stringify(buildManifest(registry), null, 2)}\n`)
console.log('manifest.json written')

/**
 * Regenerates spec/design.schema.json, the JSON Schema of the app design file, from the compiled CJS output.
 * Run `node scripts/gen-design-schema.mjs --check` in CI to fail if it is stale (build first: `npm run build`).
 */
import { readFileSync, writeFileSync } from 'fs'
import { createRequire } from 'module'

const CHECK = process.argv.includes('--check')
const require = createRequire(import.meta.url)
const { AppDesign } = require('../dist/cjs/design.js')
const { toJsonSchema } = require('../dist/cjs/json-schema.js')

const generated = JSON.stringify({ $ref: '#/definitions/AppDesign', definitions: { AppDesign: toJsonSchema(AppDesign) }, $schema: 'http://json-schema.org/draft-07/schema#' }, null, 2) + '\n'

if (CHECK) {
  if (generated !== readFileSync('./design.schema.json', 'utf8')) {
    console.error('design.schema.json is out of date. Run: npm run gen:design-schema')
    process.exit(1)
  }
  console.log('design.schema.json is up to date.')
} else {
  writeFileSync('./design.schema.json', generated, 'utf8')
  console.log('design.schema.json regenerated.')
}

// node export_mastra_with_move.mjs <design.json> <out>: the exporter's own Mastra export, with parts.file_move claimed `partial` for
// mastra (the exporter's `catalogue` option). TEST ONLY: it is how the decision cases run before spec/support.json says the part is
// exported for Mastra; the command line has no such switch. The steps module is bundled as `--bundle` does.
import { readFileSync } from 'node:fs'
import { bundleMastraSteps, exportDesign, loadPartCatalogue, writeExport } from '../../../packages/app-exporter/dist/index.js'

const [designPath, out] = process.argv.slice(2)
const shipped = loadPartCatalogue()
const catalogue = {
  ...shipped,
  parts: shipped.parts.map((p) => (p.id === 'parts.file_move' ? { ...p, support: { ...p.support, mastra: 'partial' } } : p)),
}
const result = exportDesign(JSON.parse(readFileSync(designPath, 'utf8')), { runtime: 'mastra', catalogue })
await writeExport(result.files, out)
await bundleMastraSteps(out)
console.log(`EXPORTED ${result.flows.map((f) => f.name).join(',')}`)

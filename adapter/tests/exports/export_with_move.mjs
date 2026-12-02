// node export_with_move.mjs <design.json> <runtime> <out>: the exporter's own export, with parts.file_move claimed `partial` for the
// runtime being exported (the exporter's `catalogue` option). TEST ONLY: it is how the decision cases run before spec/support.json
// says the part is exported; the command line has no such switch. The host is bundled as `--bundle` does.
import { readFileSync } from 'node:fs'
import { bundleHost, exportDesign, loadPartCatalogue, writeExport } from '../../../packages/app-exporter/dist/index.js'

const [designPath, runtime, out] = process.argv.slice(2)
const shipped = loadPartCatalogue()
const catalogue = {
  ...shipped,
  parts: shipped.parts.map((p) => (p.id === 'parts.file_move' ? { ...p, support: { ...p.support, [runtime]: 'partial' } } : p)),
}
const result = exportDesign(JSON.parse(readFileSync(designPath, 'utf8')), { runtime, catalogue })
await writeExport(result.files, out)
await bundleHost(out)
console.log(`EXPORTED ${result.flows.map((f) => f.name).join(',')}`)

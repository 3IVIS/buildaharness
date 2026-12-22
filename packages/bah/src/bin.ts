// The packaged entry point of `bah` (the file the standalone binary runs). cli.ts decides whether it is the entry module by comparing
// its own URL with process.argv[1], which is not true once it is bundled or embedded, so this calls main() unconditionally.
import { provideCatalogue } from '@buildaharness/app-generator'
import partsFile from '@buildaharness/nodes/parts.json'
import { providePartCatalogue } from '@buildaharness/project/node'
import { pathToFileURL } from 'node:url'
import { main } from './cli.js'
import { RUN_BUNDLE_FLAG } from './run-app.js'

// the binary carries the part descriptions inside it, instead of reading them from a node_modules it does not have
providePartCatalogue(partsFile as never)
provideCatalogue(() => partsFile as never)

const [first, bundle, ...rest] = process.argv.slice(2)
if (first === RUN_BUNDLE_FLAG && bundle) {
  // `bah run`: this process was started to be the generated app. Its entry reads process.argv like a Node program's would.
  process.argv = [process.argv[0]!, bundle, ...rest]
  await import(pathToFileURL(bundle).href)
} else {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
      process.exit(1)
    },
  )
}

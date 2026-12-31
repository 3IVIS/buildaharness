// Runs a Mastra export whose code steps are IMPORTED (compiler option code_nodes), as a real ES module: no node service,
// no sandbox. The export and its steps module sit in one folder that can find @mastra/core, ai, @ai-sdk/openai and zod.
//
//   node run_mastra_import.mjs <flow module> <inputs json>
//
// Prints one line starting with RESULT, in the shape run_mastra.mjs uses.
import { pathToFileURL } from 'node:url'
import { Mastra } from '@mastra/core'

const report = (r) => process.stdout.write(`RESULT ${JSON.stringify(r)}\n`, () => process.exit(0))
const [file, inputs] = process.argv.slice(2)
try {
  const triggerData = JSON.parse(inputs ?? '{}')
  const workflow = Object.values(await import(pathToFileURL(file).href)).find((v) => typeof v?.createRun === 'function')
  if (!workflow) throw new Error('the export holds no workflow')
  workflow.__registerMastra(new Mastra({}))
  const run = await workflow.createRun()
  const result = await run.start({ inputData: triggerData })
  if (result.status !== 'success') {
    const failed = Object.entries(result.steps ?? {}).find(([, step]) => step?.status === 'failed')
    const error = result.error ?? failed?.[1]?.error ?? result.status
    report({ status: 'error', error: String(error?.message ?? error).slice(0, 600) })
  } else {
    const state = { ...triggerData }
    for (const step of Object.values(result.steps ?? {})) {
      const output = step?.output ?? step
      if (output && typeof output === 'object' && !Array.isArray(output)) Object.assign(state, output)
    }
    report({ status: 'done', output: JSON.stringify(state) })
  }
} catch (e) {
  report({ status: 'error', error: String(e?.stack?.split('\n')[0] ?? e).slice(0, 600) })
}

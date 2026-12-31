// Runs a Mastra export whose code steps are IMPORTED, as a real ES module, and decides the approval a step asks for. The host of the
// run is this script: a step that needs approval suspends the workflow, and the run is resumed with { approved } as the third argument says.
//
//   node run_mastra_decide.mjs <flow module> <inputs json> [approve|deny]
//
// Prints one line starting with RESULT: {status: 'done'|'error'|'suspended', output?, error?, suspended?} where `suspended` is what the
// workflow was suspended with (the approval to decide), also when it was then resumed.
import { pathToFileURL } from 'node:url'
import { Mastra } from '@mastra/core'
import { InMemoryStore } from '@mastra/core/storage'

const report = (r) => process.stdout.write(`RESULT ${JSON.stringify(r)}\n`, () => process.exit(0))
const [file, inputs, decision] = process.argv.slice(2)
const failure = (result) => {
  const failed = Object.entries(result.steps ?? {}).find(([, step]) => step?.status === 'failed')
  const error = result.error ?? failed?.[1]?.error ?? result.status
  return String(error?.message ?? error).slice(0, 600)
}
try {
  const inputData = JSON.parse(inputs ?? '{}')
  const workflow = Object.values(await import(pathToFileURL(file).href)).find((v) => typeof v?.createRun === 'function')
  if (!workflow) throw new Error('the export holds no workflow')
  workflow.__registerMastra(new Mastra({ storage: new InMemoryStore() }))
  const run = await workflow.createRun()
  let result = await run.start({ inputData })
  let suspended
  if (result.status === 'suspended') {
    const path = result.suspended?.[0] ?? []
    const stepId = path[path.length - 1]
    suspended = { step: stepId, payload: result.steps?.[stepId]?.suspendPayload }
    if (decision === 'approve' || decision === 'deny') {
      result = await run.resume({ step: path.length > 1 ? path : stepId, resumeData: { approved: decision === 'approve' } })
    }
  }
  if (result.status === 'suspended') report({ status: 'suspended', suspended })
  else if (result.status !== 'success') report({ status: 'error', error: failure(result), suspended })
  else {
    const state = { ...inputData }
    for (const step of Object.values(result.steps ?? {})) {
      const output = step?.output ?? step
      if (output && typeof output === 'object' && !Array.isArray(output)) Object.assign(state, output)
    }
    report({ status: 'done', output: JSON.stringify(state), suspended })
  }
} catch (e) {
  report({ status: 'error', error: String(e?.stack?.split('\n')[0] ?? e).slice(0, 600) })
}

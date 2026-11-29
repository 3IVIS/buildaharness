// Run one compiled Mastra workflow through the real runner (mastra-runner/dist/executor.js), once.
//
//   node --experimental-vm-modules run_mastra.mjs <code file> <inputs json>
//
// The code is handed over exactly as run_api.py sends it. Prints one line starting with RESULT.
import { readFileSync } from 'node:fs'
import { executeWorkflow } from '../../../mastra-runner/dist/executor.js'
import { jobStore } from '../../../mastra-runner/dist/job-store.js'

const report = (r) => {
  process.stdout.write(`RESULT ${JSON.stringify(r)}\n`, () => process.exit(0))
}

jobStore.create('export-baseline')
try {
  await executeWorkflow('export-baseline', readFileSync(process.argv[2], 'utf8'), JSON.parse(process.argv[3] ?? '{}'))
  const job = jobStore.get('export-baseline')
  if (job.status === 'done') report({ status: 'done', output: job.result ?? '' })
  else if (job.status === 'suspended') report({ status: 'paused' })
  else report({ status: 'error', error: String(job.error ?? job.status).slice(0, 600) })
} catch (e) {
  report({ status: 'error', error: String(e?.stack?.split('\n')[0] ?? e).slice(0, 600) })
}

// Runs the mail catch-up flow in the buildaharness runtime against the scripted model, to compare an export with.
//
//   node run_here.mjs <bundled export host> <model base url> <inputs json>
import { pathToFileURL } from 'node:url'

const [host, base, inputs] = process.argv.slice(2)
const { runHere } = await import(pathToFileURL(host).href)
const ask = async (system, user) => {
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'scripted', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  })
  return (await response.json()).choices[0].message.content
}
const run = await runHere(JSON.parse(inputs), ask)
process.stdout.write(`RESULT ${JSON.stringify(run)}\n`, () => process.exit(0))

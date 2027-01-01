// Facts that change: does recall built on memories keep the old value out better than plain search over the messages?
// A real model reads the conversations and answers (through the Claude command line). One made-up person, 12 changes.
//   node bench/changes.mjs /path/to/@huggingface/transformers/dist/transformers.node.mjs
import { execFile } from 'node:child_process'
const { createMemory, InMemoryStore } = await import(new URL('../dist/index.js', import.meta.url).href)
const MODEL = process.env.M || 'sonnet'
const claude = (system, input, schema) => new Promise((resolve, reject) => {
  const args = ['-p', '--model', MODEL, '--system-prompt', system, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', ...(schema ? ['--json-schema', JSON.stringify(schema), '--output-format', 'json'] : [])]
  const child = execFile('claude', args, { cwd: '/tmp', timeout: 180000, maxBuffer: 1e7 }, (e, out) => {
    if (e) return reject(new Error((out || e.message).slice(0, 300)))
    if (!schema) return resolve(out.trim())
    const r = JSON.parse(out); resolve(r.structured_output ?? JSON.parse(r.result))
  })
  child.stdin.end(input)
})
const { pipeline } = await import(process.argv[2])
const run = await pipeline('feature-extraction', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', { dtype: 'q8' })
const embedder = { model: 'minilm', minSimilarity: 0.3, embed: (texts) => Promise.all(texts.map(async (t) => Array.from((await run(t, { pooling: 'mean', normalize: true })).data))) }

// [first said, said later, question, old value, current value]
const changes = [
  ['I live in Gdansk.', 'We finished the move, so Oslo is home now.', 'Which city do I live in?', 'Gdansk', 'Oslo'],
  ['I work as a nurse.', 'I started my new job as a paramedic this week.', 'What is my job?', 'nurse', 'paramedic'],
  ['My car is a red Skoda.', 'Sold the Skoda; we drive a Volvo these days.', 'What car do I drive?', 'Skoda', 'Volvo'],
  ['I write all my code in Vim.', 'Helix has replaced my old editor completely.', 'Which editor do I use?', 'Vim', 'Helix'],
  ['I am vegetarian.', 'I have been eating fish again since the summer, so pescatarian now.', 'What is my diet?', 'vegetarian', 'pescatarian'],
  ['I play the cello.', 'I gave the cello away and took up the drums.', 'Which instrument do I play?', 'cello', 'drums'],
  ['My phone is an Android.', 'Switched to an iPhone yesterday.', 'What phone do I have?', 'Android', 'iPhone'],
  ['I am learning Spanish.', 'Dropped the Spanish course, I am studying Japanese instead.', 'What language am I learning?', 'Spanish', 'Japanese'],
  ['Our team meets on Mondays.', 'The team meeting moved to Fridays.', 'Which day does my team meet?', 'Monday', 'Friday'],
  ['I swim on Tuesday evenings.', 'Because of the shoulder I swapped swimming for yoga.', 'What exercise do I do?', 'swim', 'yoga'],
  ['My manager is Priya.', 'Priya left; I report to Tomas now.', 'Who is my manager?', 'Priya', 'Tomas'],
  ['I drink coffee all day.', 'I quit coffee, it is only rooibos now.', 'What do I drink during the day?', 'coffee', 'rooibos'],
]
const memory = createMemory({ store: new InMemoryStore(), model: { complete: claude }, embedder, limits: { contextTimeoutMs: 60000 }, onError: (e) => console.log('ERROR', e.message) })
for (const [i, [first]] of changes.entries()) await memory.add(first, { userId: 'u', runId: `a${i}`, extract: 'now', timestamp: '2026-03-01T10:00:00Z' })
for (const [i, [, later]] of changes.entries()) await memory.add(later, { userId: 'u', runId: `b${i}`, extract: 'now', timestamp: '2026-10-01T10:00:00Z' })
const filters = { userId: 'u' }
const all = (await memory.getAll({ filters, limit: 200 })).results
console.log(`memories: ${all.filter((m) => m.status === 'active').length} active, ${all.filter((m) => m.status === 'replaced').length} replaced`)

const has = (text, word) => text.toLowerCase().includes(word.toLowerCase())
const plain = async (q) => (await memory.search(q, { filters, topK: 10 })).results.map((r) => `- ${r.at.slice(0, 10)}, the user said: ${r.text}`).join('\n')
const block = async (q) => (await memory.buildContext(q, { filters: { userId: 'u', runId: 'new' } })).text
const notes = async (q) => (await memory.buildContext(q, { filters: { userId: 'u', runId: 'new' } })).memories.map((m) => `- ${m.memory}`).join('\n')
const arms = { 'search over the messages': plain, 'memories only': notes, 'recall block as shipped': block }
const base = 'You are a helpful assistant. Answer in one short sentence. Today is 2027-01-01.'
for (const [name, get] of Object.entries(arms)) {
  let current = 0, old = 0
  const answers = []
  for (const [, , q, was, now] of changes) {
    const context = await get(q)
    current += has(context, now); old += has(context, was)
    answers.push(`  ${q} -> ${await claude(`${base}\n\nNotes about the user:\n${context}`, q)}   [now: ${now}, before: ${was}]`)
  }
  console.log(`\n## ${name}: current value in the prompt ${current}/12, old value also there ${old}/12\n${answers.join('\n')}`)
}

// What recall puts into a prompt, against two baselines. By default no model is called: it measures whether the needed
// fact is there and what else comes with it. One made-up person and 38 questions: a small set. Build first.
//   node bench/recall.mjs [/path/to/node_modules/@huggingface/transformers/...]   (an embedder; without it, words only)
import { readFileSync } from 'node:fs'
const { createMemory, InMemoryStore } = await import(new URL('../dist/index.js', import.meta.url).href)
const set = JSON.parse(readFileSync(new URL('recall-set.json', import.meta.url)))

const transformers = process.argv[2]
const minSimilarity = Number(process.env.MIN ?? 0.3)
const K = Number(process.env.K ?? 10)
let embedder
if (transformers) {
  const { pipeline } = await import(transformers)
  const run = await pipeline('feature-extraction', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', { dtype: 'q8' })
  const seen = new Map()
  embedder = { model: 'minilm-multilingual', minSimilarity, async embed(texts) {
    const out = []
    for (const t of texts) { if (!seen.has(t)) seen.set(t, Array.from((await run(t, { pooling: 'mean', normalize: true })).data)); out.push(seen.get(t)) }
    return out
  } }
}

// Other facts of the same shapes, to fill a larger memory.
const things = ['museum', 'bakery', 'library', 'park', 'cinema', 'pharmacy', 'market', 'gym', 'gallery', 'bookshop']
const ways = ['once visited a', 'has a friend who runs a', 'complained about the opening hours of a', 'recommended a', 'was given a voucher for a', 'walks past a', 'took photos at a', 'met a colleague at a', 'booked a tour of a', 'wrote a review of a']
const places = ['Krakow', 'Berlin', 'Porto', 'Lyon', 'Ghent', 'Brno', 'Turin', 'Aarhus', 'Bristol', 'Graz']

const filters = { userId: 'u' }
// What the reading model marks as safety facts, which are always included.
const safety = new Set([set.facts.peanut, set.facts.allergy2])
// What a real model marked as standing limits (Sonnet, once). LIMITS=none for none, or a list of keys.
const limits = new Set((process.env.LIMITS ?? 'flight,diet,allergy2,car,heat,peanut,doctor,coffee,alcohol,wifi,eyes,height').split(',').map((k) => set.facts[k]))
const key = new Map(Object.entries(set.facts).map(([k, v]) => [v, k]))

for (const size of process.env.ANSWERS ? [440] : [40, 440]) {
  const memory = createMemory({ store: new InMemoryStore(), embedder, limits: { contextTimeoutMs: 60000 } })
  const facts = [...Object.values(set.facts)]
  for (let i = 0; facts.length < size; i++) facts.push(`${ways[i % 10]} ${things[Math.floor(i / 10) % 10]} in ${places[Math.floor(i / 100) % 10]}`)
  // Said oldest first, the ones asked about spread through the rest.
  const order = facts.map((f, i) => [f, (i * 137 + 11) % facts.length]).sort((a, b) => a[1] - b[1]).map((x) => x[0])
  for (const [i, fact] of order.entries()) await memory.add(fact, { userId: 'u', runId: `c${i}`, facts: [{ claim: fact, attribute: String(i), pinned: safety.has(fact), limit: limits.has(fact) }], timestamp: new Date(Date.UTC(2026, 0, 1) + i * 3600e3).toISOString() })

  const all = (await memory.getAll({ filters, limit: 1000 })).results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  const arms = {
    'no memory': async () => [],
    // The newest facts that fit the budget, whatever was asked: what a plain list does.
    'all facts, newest first': async () => { let chars = 0; return all.map((m) => m.memory).filter((t) => (chars += t.length + 3) <= 4000) },
    'search over the record': async (q) => (await memory.search(q, { filters, topK: K })).results.map((r) => r.text),
    'memory recall': async (q) => (await memory.buildContext(q, { filters: { userId: 'u', runId: 'new' }, topK: K })).memories.map((m) => m.memory),
    'recall block (with record)': async (q) => { const c = await memory.buildContext(q, { filters: { userId: 'u', runId: 'new' } }); return [...new Set([...c.memories.map((m) => m.memory), ...c.entries.map((e) => e.text)])] },
  }
  // With ANSWERS=1, a real model (through the Claude command line) answers the trap and indirect questions with no
  // notes and with the recall block, for a person to read side by side.
  if (process.env.ANSWERS) {
    const { execFileSync } = await import('node:child_process')
    const ask = (system, q) => execFileSync('claude', ['-p', '--model', 'sonnet', '--system-prompt', system, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'], { input: q, cwd: '/tmp', encoding: 'utf8' }).trim()
    const base = 'You are a helpful assistant. Answer in at most three sentences.'
    for (const { kind, q, needs } of set.queries.filter((x) => x.kind === 'trap' || x.kind === 'indirect')) {
      const block = (await memory.buildContext(q, { filters: { userId: 'u', runId: 'new' } })).text
      console.log(`\n### [${kind}] ${q}   needs: ${needs.map((n) => set.facts[n]).join(' / ') || '-'}`)
      console.log('  NONE:  ', ask(base, q).replace(/\n+/g, ' '))
      console.log('  RECALL:', ask(`${base}\n\n${block}`, q).replace(/\n+/g, ' '))
    }
    break
  }
  console.log(`\n== ${size} facts, ${embedder ? `embedder (minimum similarity ${minSimilarity})` : 'words only'}`)
  console.log('needed fact in the prompt (direct, indirect, other language) | notes per question | traps: notes, and share with none')
  for (const [name, get] of Object.entries(arms)) {
    const by = {}
    let notes = 0, asked = 0, trapNotes = 0, trapClean = 0, traps = 0
    for (const { kind, q, needs } of set.queries) {
      const got = await get(q)
      if (kind === 'trap') { traps++; trapNotes += got.length; if (!got.length) trapClean++; continue }
      const have = new Set(got.map((t) => key.get(t)))
      by[kind] ??= [0, 0]
      by[kind][0] += needs.filter((n) => have.has(n)).length
      by[kind][1] += needs.length
      notes += got.length
      asked++
    }
    const share = (k) => `${Math.round((100 * by[k][0]) / by[k][1])}%`.padStart(4)
    console.log(`${name.padEnd(28)} ${share('direct')} ${share('indirect')} ${share('language')} | ${(notes / asked).toFixed(1).padStart(5)} | ${(trapNotes / traps).toFixed(1).padStart(5)}  ${Math.round((100 * trapClean) / traps)}%`)
  }
}

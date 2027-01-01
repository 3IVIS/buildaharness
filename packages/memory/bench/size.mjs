// How recall and adding behave as one user's memory grows, on SQLite. Run after `npm run build`:
//   node bench/size.mjs [memories] [messages] [vector size]
// With a vector size, every memory and message gets a random vector and recall also searches by meaning.
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemory } from '../dist/index.js'
import { SqliteStore } from '../dist/sqlite-store.js'

const MEMORIES = Number(process.argv[2] ?? 10_000)
const MESSAGES = Number(process.argv[3] ?? MEMORIES * 2)
const DIM = Number(process.argv[4] ?? 0)
const dir = mkdtempSync(join(tmpdir(), 'memory-size-'))
const store = new SqliteStore(join(dir, 'memory.db'))
const vectorOf = () => Array.from({ length: DIM }, () => random() - 0.5)
const embedder = DIM ? { model: 'random', embed: async (texts) => texts.map(vectorOf) } : undefined
const memory = createMemory({ store, embedder, limits: { contextTimeoutMs: 120_000 } })

// A fixed pseudo-random sequence, so that runs compare. Word frequencies are skewed, as in real text.
let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const word = () => `w${Math.floor(random() ** 3 * 20_000)}`
const sentence = (n) => Array.from({ length: n }, word).join(' ')
const now = new Date().toISOString()

for (let from = 0; from < MEMORIES; from += 5000) {
  const docs = []
  for (let i = from; i < Math.min(from + 5000, MEMORIES); i++) {
    const text = sentence(10)
    const pinned = i % 10_000 === 0
    docs.push({
      collection: 'memory', id: `m${i}`, a: pinned ? 'active!' : 'active', b: `s${i % 500}`, text,
      data: { id: `m${i}`, memory: text, status: 'active', strength: 'established', lifetime: 'lasting', appliesWhen: [], origin: 'user', how: 'said', pinned, scope: { userId: 'u' }, createdAt: now, updatedAt: now },
    })
  }
  await store.commit('u', docs)
  if (DIM) for (const d of docs) await store.putDocVector('u', 'memory', d.id, 'random', vectorOf())
}
for (let from = 0; from < MESSAGES; from += 5000) {
  const batch = []
  for (let i = from; i < Math.min(from + 5000, MESSAGES); i++) {
    batch.push({ kind: 'message', id: `e${i}`, scope: { userId: 'u' }, conversationId: `c${Math.floor(i / 100)}`, role: 'user', text: sentence(20), at: now })
  }
  await store.append(batch)
  if (DIM) await store.putVectors('u', 'random', batch.map((e) => ({ id: e.id, vector: vectorOf() })))
}

async function timed(times, task) {
  const ms = []
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    await task(i)
    ms.push(performance.now() - start)
  }
  ms.sort((a, b) => a - b)
  return { median: +ms[Math.floor(times / 2)].toFixed(1), p95: +ms[Math.floor(times * 0.95)].toFixed(1) }
}

const recall = await timed(40, () => memory.buildContext(sentence(8), { filters: { userId: 'u', runId: 'now' } }))
const add = await timed(40, () => memory.add([{ role: 'user', content: sentence(20) }], { userId: 'u', runId: 'now' }))
console.log(JSON.stringify({ memories: MEMORIES, messages: MESSAGES, vectorSize: DIM, recallMs: recall, addMs: add, fileMB: Math.round(statSync(join(dir, 'memory.db')).size / 1e6) }))
await memory.close()
rmSync(dir, { recursive: true, force: true })

// @vitest-environment node
// Data compatibility between the Python twin and this service. Both replay the same scripted history (golden-script.ts here; the Python half is
// in adapter/tests/test_memory_rest_cases.py) with a constant clock and the same flags, and dump what they stored under the contract keys:
//   golden/python-written.json   written by the Python twin; read here
//   golden/ts-written.json       written by this service; read by the Python twin (also through its SQL layout)
// Each file holds `store` (what is in the store, key by key) and `read` (what the other side must read back from it).
// `UPDATE_GOLDEN=1 npx vitest run golden` rewrites ts-written.json; the Python test rewrites python-written.json the same way.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FileMemoryStore } from './file-store'
import { openOwnerMemory } from './memory'
import { recordCandidates } from './record'
import { InMemoryMemoryStore, type MemoryStore } from './store'
import { STORE_KEYS } from './contract'
import type { CandidateIn } from './validate'
import { GOLDEN, OWNER, dump, goldenFile, json, load, readEverything, sorted, writeScript } from './golden-script'

const user = (text: string, extra: Partial<CandidateIn> = {}): CandidateIn => ({ text, durable: true, source: 'user_asserted', ...extra })
const open = (store: MemoryStore) => openOwnerMemory({ store, owner: OWNER, clock: () => '2026-01-01T00:00:00.000Z', flags: { writeGate: true, auditLog: true }, writeMode: 'staged' })

describe('golden records: Python and TypeScript read each other\'s data', () => {
  it('what this service writes equals ts-written.json (UPDATE_GOLDEN=1 rewrites it)', async () => {
    const store = new InMemoryMemoryStore()
    await writeScript(store)
    const produced = { owner: OWNER, store: sorted(await dump(store)), read: json(await readEverything(store)) }
    if (process.env.UPDATE_GOLDEN === '1') writeFileSync(join(GOLDEN, 'ts-written.json'), `${JSON.stringify(produced, null, 1)}\n`)
    expect(json(produced)).toEqual(goldenFile('ts-written.json'))
  })

  it('the same history written by the Python twin and by this service is the same data', async () => {
    const ts = goldenFile('ts-written.json')
    const py = goldenFile('python-written.json')
    expect(ts.store).toEqual(py.store)
    expect(ts.read).toEqual(py.read)
  })

  for (const [label, make] of [
    ['in-memory store', () => ({ store: new InMemoryMemoryStore(), cleanup: () => {} })],
    ['file store', () => {
      const dir = mkdtempSync(join(tmpdir(), 'memory-golden-'))
      return { store: new FileMemoryStore(dir) as MemoryStore, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
    }],
  ] as const) {
    it(`reads python-written.json from the ${label} exactly as the Python twin read it`, async () => {
      const { store, cleanup } = make()
      try {
        const py = goldenFile('python-written.json')
        await load(store, py.store)
        expect(json(await readEverything(store))).toEqual(py.read)
        expect(sorted(await dump(store))).toEqual(py.store) // reading changes nothing
      } finally {
        cleanup()
      }
    })
  }

  it('keeps writing on top of the Python twin\'s data (a record, then an undo of the first Python entry)', async () => {
    const store = new InMemoryMemoryStore()
    await load(store, goldenFile('python-written.json').store)
    const m = open(store)
    await m.setOff(false)
    const before = await m.list<{ seq: number }>(STORE_KEYS.audit)
    const res = await recordCandidates(m, { sessionId: 's1', candidates: [user('Plays chess.')], writer: 'in_turn' })
    expect(res.outcomes[0].route).toBe('durable')
    const after = await m.list<{ seq: number; op: string }>(STORE_KEYS.audit)
    expect(after[after.length - 1].seq).toBe(before[before.length - 1].seq + 1) // seq continues where Python stopped
    expect((await m.service.undoAudit(after[after.length - 1].seq)).ok).toBe(true)
  })
})

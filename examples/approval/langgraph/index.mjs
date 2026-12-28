// LangGraph.js + buildaharness: approval bound to what was shown, and undo.
// No model: the "agent decided to change an email" step is a plain node.
import { Annotation, Command, END, MemorySaver, START, StateGraph, interrupt } from '@langchain/langgraph'
import { InMemoryAdapter, adapterLogStore, createChangeLog } from '@buildaharness/runtime'
import { NotAppliedError, createApprovals, memoryStore } from '@buildaharness/runtime/approval'

// ---- your system of record (outside state) ----
const crm = new Map([
  ['c1', { email: 'old@example.com', plan: 'free' }],
  ['c2', { email: 'second@example.com', plan: 'free' }],
])

// ---- change log: makes the write undoable ----
const log = createChangeLog({
  kind: 'customer',
  subject: {
    read: async (id) => structuredClone(crm.get(id) ?? null),
    write: async (changes) => changes.map(({ id, to }) => {
      if (to === null) crm.delete(id)
      else crm.set(id, structuredClone(to))
      return { id }
    }),
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  },
  store: adapterLogStore(new InMemoryAdapter(), { prefix: 'changes:', retain: 20 }),
})

// ---- approval: what may run only after a yes ----
const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    set_email: {
      parse: (raw) => {
        if (typeof raw?.id !== 'string' || typeof raw?.email !== 'string') throw new Error('bad payload')
        return { id: raw.id, email: raw.email }
      },
      preview: async ({ id, email }) => {
        const record = crm.get(id)
        if (!record) throw new Error(`no customer ${id}`)
        return {
          shown: { summary: `${id}: email ${record.email} -> ${email}`, reversible: true },
          // The fingerprint covers kind, payload and basis, NOT the summary above.
          // Anything that must not move between "shown" and "done" goes here.
          basis: { record },
        }
      },
      apply: async ({ id, email }, { basis }) => {
        const change = await log.preview([{ id, next: (before) => ({ ...before, email }) }])
        // Check once more at the point of writing.
        if (JSON.stringify(change.rows[0]?.before) !== JSON.stringify(basis.record)) throw new NotAppliedError('record moved')
        const done = await log.apply(change, { label: `set email of ${id}` })
        if (done.status !== 'applied') throw new NotAppliedError(done.status)
        return { actionId: done.record.actionId }
      },
    },
  },
})

// ---- the graph ----
const State = Annotation.Root({ id: Annotation(), email: Annotation(), pendingId: Annotation(), outcome: Annotation() })

// Staging has its own node: a node with interrupt() runs again from the top on resume.
const propose = async ({ id, email }) => ({ pendingId: (await approvals.stage('set_email', { id, email })).id })

const ask = async ({ pendingId }) => {
  const p = await approvals.get(pendingId)
  // Gone: already applied or rejected, or the store did not outlive the checkpoint.
  if (!p) return { outcome: { status: 'refused', reason: 'unknown' } }
  const answer = interrupt({ id: p.id, fingerprint: p.fingerprint, shown: p.shown })
  if (!answer.approved) {
    await approvals.reject(pendingId)
    return { outcome: { status: 'rejected' } }
  }
  // Use the fingerprint the person sends back, never a freshly computed one.
  return { outcome: await approvals.approve(pendingId, answer.fingerprint) }
}

const graph = new StateGraph(State)
  .addNode('propose', propose)
  .addNode('ask', ask)
  .addEdge(START, 'propose')
  .addEdge('propose', 'ask')
  // The state moved: ask again, with the new preview.
  .addConditionalEdges('ask', ({ outcome }) => (outcome.reason === 'changed' ? 'ask' : END), ['ask', END])
  .compile({ checkpointer: new MemorySaver() })

// ---- demo ----
const yes = (shown) => new Command({ resume: { approved: true, fingerprint: shown.fingerprint } })
const run = (thread) => ({ configurable: { thread_id: thread } })

console.log('1. Action held')
let out = await graph.invoke({ id: 'c1', email: 'new@example.com' }, run('a'))
const first = out.__interrupt__[0].value
console.log('   shown:', first.shown.summary)
console.log('   email still:', crm.get('c1').email)

console.log('2. Approval applies it once')
out = await graph.invoke(yes(first), run('a'))
console.log('   result:', out.outcome.status, '| email now:', crm.get('c1').email)
const again = await approvals.approve(first.id, first.fingerprint)
console.log('   same approval again:', again.status, again.reason)

console.log('3. Undo the applied change')
const undone = await log.undo((await log.latestUndoable()).actionId)
console.log('   restored:', undone.restored.join(','), '| email now:', crm.get('c1').email, '| plan kept:', crm.get('c1').plan)
console.log('4. A changed state is refused')
out = await graph.invoke({ id: 'c2', email: 'third@example.com' }, run('b'))
const second = out.__interrupt__[0].value
console.log('   shown:', second.shown.summary)
crm.set('c2', { ...crm.get('c2'), plan: 'enterprise' }) // someone else edits the record
console.log('   meanwhile plan -> enterprise (the summary would read the same)')
out = await graph.invoke(yes(second), run('b'))
console.log('   result:', out.outcome.status, out.outcome.reason, '| email still:', crm.get('c2').email)
console.log('   the graph is paused again with a new fingerprint:', out.__interrupt__[0].value.fingerprint !== second.fingerprint)
out = await graph.invoke(new Command({ resume: { approved: false } }), run('b'))
console.log('   person says no:', out.outcome.status)


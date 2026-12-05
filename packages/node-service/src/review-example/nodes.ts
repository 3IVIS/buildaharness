// A small review over a batch of documents, as registered nodes: pick what has not been judged, ask a model about each
// batch, record the answers. It exists to prove that `map_nodes` exports to all four frameworks
// (adapter/tests/test_export_review_example.py). It is an example, not a shared part.
import { z } from 'zod'
import { createRegistry, defineNode, type NodeDeclaration } from '@buildaharness/nodes'

export interface Document {
  id: string
  text: string
}

export interface Judgement {
  documentId: string
  kind: string
  needsAction: boolean
}

export interface DocumentsPort {
  documents: Document[]
  judged: Map<string, Judgement>
}

declare module '@buildaharness/nodes' {
  interface NodePorts {
    documents: DocumentsPort
  }
}

const exported = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' } as const
const common = { version: 1, approval: 'none', events: [], support: { ...exported } } satisfies Partial<NodeDeclaration>

export const select = defineNode({
  ...common,
  id: 'docs.select',
  description: 'The documents not judged yet, in batches ready for a model.',
  kind: 'code',
  effects: { level: 'read', network: [], storage: ['documents'] },
  budget: { modelCalls: 0, timeMs: 60_000 },
  input: z.object({ batchSize: z.number().int().positive() }),
  output: z.object({ batches: z.array(z.object({ ids: z.array(z.string()), text: z.string() })) }),
  failure: 'closed',
  ports: ['documents'],
  run: async ({ batchSize }, { ports: { documents } }) => {
    const pending = documents.documents.filter((d) => !documents.judged.has(d.id))
    const batches: { ids: string[]; text: string }[] = []
    for (let i = 0; i < pending.length; i += batchSize) {
      const chunk = pending.slice(i, i + batchSize)
      batches.push({ ids: chunk.map((d) => d.id), text: chunk.map((d) => `Document ${JSON.stringify(d.id)}\n${d.text}`).join('\n\n') })
    }
    return { batches }
  },
})

const Entry = z.object({
  documentId: z.string(),
  kind: z.enum(['request', 'notice', 'receipt', 'other']),
  needsAction: z.boolean(),
  urgency: z.enum(['now', 'soon', 'later', 'none']),
  due: z.string().optional(),
  reason: z.string(),
  owner: z.object({ name: z.string(), team: z.string().optional() }).optional(),
})

export const SYSTEM_PROMPT =
  'You review documents. For each one, say what kind it is, whether it needs action and how soon. Answer with JSON only: ' +
  '{"judged":[{"documentId":string,"kind":"request|notice|receipt|other","needsAction":boolean,"urgency":"now|soon|later|none","reason":one sentence}]}.'

// Reads an answer as the generated step does: from the first brace to the last, then only the entries that fit.
function readEntries(answer: string): z.infer<typeof Entry>[] {
  let raw: unknown
  try {
    raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1))
  } catch {
    return []
  }
  const list = (raw as { judged?: unknown } | null)?.judged
  return Array.isArray(list) ? list.flatMap((item) => Entry.safeParse(item).data ?? []) : []
}

export const judge = defineNode({
  ...common,
  id: 'docs.judge',
  description: 'Decides, for each document of a batch, whether it needs action.',
  kind: 'model',
  effects: { level: 'none', network: [], storage: [] },
  budget: { modelCalls: 1, timeMs: 300_000 },
  prompts: { system: { version: 1, text: SYSTEM_PROMPT, slots: [] } },
  answer: { system: 'system', user: 'text', list: 'judged', output: 'entries', maxTokens: 2048 },
  trust: { text: 'untrusted_external_content' },
  input: z.object({ text: z.string() }),
  output: z.object({ entries: z.array(Entry) }),
  failure: 'closed',
  ports: ['model'],
  run: async ({ text }, { ports, prompt }) => {
    const answer = await ports.model.callChatSync([
      { role: 'system', content: prompt('system') },
      { role: 'user', content: text },
    ])
    const entries = readEntries(answer)
    if (!entries.length) throw new Error('the answer held no usable entry')
    return { entries }
  },
})

export const record = defineNode({
  ...common,
  id: 'docs.record',
  description: 'Writes the judgements of one batch. An id outside the batch is ignored.',
  kind: 'code',
  effects: { level: 'reversible', network: [], storage: ['judgements'] },
  budget: { modelCalls: 0, timeMs: 60_000 },
  input: z.object({ ids: z.array(z.string()), entries: z.array(Entry) }),
  output: z.object({ written: z.array(z.string()), unanswered: z.array(z.string()) }),
  failure: 'closed',
  ports: ['documents'],
  run: async ({ ids, entries }, { ports: { documents } }) => {
    const written: string[] = []
    for (const e of entries) {
      if (!ids.includes(e.documentId) || written.includes(e.documentId)) continue
      documents.judged.set(e.documentId, { documentId: e.documentId, kind: e.kind, needsAction: e.needsAction })
      written.push(e.documentId)
    }
    return { written, unanswered: ids.filter((id) => !written.includes(id)) }
  },
})

export const reviewNodes = createRegistry([select, judge, record])

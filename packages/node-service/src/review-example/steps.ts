// The example's code steps as plain functions, for an export that imports them (compiler option `code_nodes`, Mastra)
// instead of calling the node service. The module owns its ports; a step is (input, { config, run_id, step }) => output.
// The same registry nodes run: input and output are checked as the service checks them.
import { select, record, type DocumentsPort } from './nodes.js'

const documents: DocumentsPort = {
  documents: Array.from({ length: 10 }, (_, i) => ({ id: `doc-${i + 1}`, text: `Document number ${i + 1}: please check the figures in section ${i + 1}.` })),
  judged: new Map(),
}

type Context = { config?: Record<string, never> }
const ports = () => ({ documents }) as never

export const docs_select = (input: object, { config = {} }: Context = {}) => select(input as never, { ports: ports(), config })
export const docs_record = (input: object, { config = {} }: Context = {}) => record(input as never, { ports: ports(), config })

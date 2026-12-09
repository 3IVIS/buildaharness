// What a design's `record_ops` become: src/record-ops.ts, a typed table of operations on a stored record, each calling the function its `fn`
// names (an export of a described part, or of an app module the design declares) with the arguments the design declares, and the methods
// over a record store (`parts.article_ops` `createRecordOps`: load, compute, save only when the outcome has a record, give the result).
// Nothing is written for a design without the section.
import type { AppDesign, DesignRecordOp, PartCatalogue } from '@buildaharness/flow-spec/design'
import { RT, assemble, lit, type SectionFile, type, value } from './section-support.js'
import { Lines, oneLine, prop, str } from './text.js'

type Arg = NonNullable<DesignRecordOp['args']>[number]

const argType = (a: Arg): string => (a.enum ? a.enum.map(str).join(' | ') : a.type === 'string_list' ? 'string[]' : a.type)

/** `[commentId: string, state: 'open' | 'addressed']`: the operation's own arguments, named as the design names them. */
export function argsTuple(args: readonly Arg[]): string {
  return `[${args.map((a) => `${a.name}${a.optional ? '?' : ''}: ${argType(a)}`).join(', ')}]`
}

const resultType = (op: DesignRecordOp): string => {
  const r = op.result ?? 'none'
  return r === 'none' ? 'undefined' : r === 'record' ? 'E' : r
}

/** The import of a function: from the part's package or from the app module (relative to `src/`). */
function importOf(d: AppDesign, catalogue: PartCatalogue | undefined, op: DesignRecordOp): { module: string; export: string } {
  if ('part' in op.fn) {
    const part = catalogue?.parts.find((p) => p.id === (op.fn as { part: string }).part)
    return { module: part?.implementation?.import ?? RT, export: op.fn.export }
  }
  const path = d.app_modules![op.fn.module]!.path
  const rel = path.replace(/^src\//, './').replace(/\.ts$/, '.js')
  return { module: rel.startsWith('./') ? rel : `../${rel}`, export: op.fn.export }
}

const isDeclaredOp = (op: DesignRecordOp): boolean => 'part' in op.fn && op.fn.export === 'declaredOp'
const usesContext = (op: DesignRecordOp): boolean => isDeclaredOp(op) || op.context === true

export function recordOpsFile(d: AppDesign, header: string, catalogue?: PartCatalogue): string {
  const ops = Object.entries(d.record_ops!)
  const code = new Lines()
  const imports = new Map<string, string>()
  const local = (op: DesignRecordOp): string => {
    const at = importOf(d, catalogue, op)
    const other = imports.get(at.export)
    if (other !== undefined && other !== at.module) throw new Error(`record_ops: "${at.export}" is imported from both ${other} and ${at.module}; the generator writes one name per function. Use another export in one of them`)
    imports.set(at.export, at.module)
    return at.export
  }
  const anyRecord = ops.some(([, op]) => op.result === 'record')

  code.push(
    '/** What the operations need from outside: the clock (for a field set to the time now). */',
    'export interface RecordOpsContext {',
    '  now?: () => string',
    '}',
    '',
  )
  code.push(
    '/**',
    ' * The operations of the design (`record_ops`), each a function of the loaded record and its own arguments that gives what to save and what to',
    ' * give back. `B` is the record, `E` the entry an operation that picks one gives.',
    ' */',
  )
  const entries: string[][] = []
  for (const [name, op] of ops) {
    const args = argsTuple(op.args ?? [])
    const r = resultType(op)
    const lines = [`/** ${oneLine(op.description)} */`]
    if (isDeclaredOp(op)) {
      lines.push(`${prop(name)}: declaredOp<B, ${args}, ${r}>(${lit(op.config)} as DeclaredRecordOp, context),`)
    } else {
      const fn = local(op)
      const made = [op.config !== undefined ? lit(op.config) : undefined, op.context ? 'context' : undefined].filter((x) => x !== undefined)
      const callee = made.length > 0 ? `${fn}(${made.join(', ')})` : fn
      if (op.args === undefined) {
        lines.push(`${prop(name)}: moduleOp<B>()(${callee}),`)
      } else lines.push(`${prop(name)}: ${callee} as (record: B, ...args: ${args}) => OpOutcome<B, ${r}> | Promise<OpOutcome<B, ${r}>>,`)
    }
    entries.push(lines)
  }
  code.block(`export function recordOpsTable<B${anyRecord ? ', E = unknown' : ''}>(${ops.some(([, op]) => usesContext(op)) ? 'context: RecordOpsContext = {}' : '_context: RecordOpsContext = {}'}) {`, () => {
    code.block('return {', () => {
      for (const lines of entries) code.push(...lines)
    }, '}')
  })
  code.blank()
  code.push(
    '/** The methods of the operations over a record store: each takes the id of the record first, then the operation\'s own arguments, and gives its result. */',
    `export function createAppRecordOps<B${anyRecord ? ', E = unknown' : ''}>(port: RecordOpsPort<B>, context: RecordOpsContext = {}) {`,
    `  return createRecordOps<B, ReturnType<typeof recordOpsTable<B${anyRecord ? ', E' : ''}>>>(port, recordOpsTable<B${anyRecord ? ', E' : ''}>(context))`,
    '}',
  )

  const candidates = [
    value(RT, 'createRecordOps'),
    value(RT, 'declaredOp'),
    value(RT, 'moduleOp'),
    type(RT, 'DeclaredRecordOp'),
    type(RT, 'OpOutcome'),
    type(RT, 'RecordOpsPort'),
    ...[...imports.entries()].map(([name, module]) => value(module, name)),
  ]
  return assemble(header, code.toString(), candidates)
}

export function recordOpsFiles(d: AppDesign, header: string, catalogue?: PartCatalogue): SectionFile[] {
  if (!d.record_ops || Object.keys(d.record_ops).length === 0) return []
  return [{ path: 'src/record-ops.ts', content: recordOpsFile(d, header, catalogue) }]
}

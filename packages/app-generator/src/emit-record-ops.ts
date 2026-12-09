// What a design's `record_ops` become: src/record-ops.ts, a typed table of operations on a stored record, each calling the function its `fn`
// names (an export of a described part, or of an app module the design declares) with the arguments the design declares, and the methods
// over a record store (`parts.article_ops` `createRecordOps`: load, compute, save only when the outcome has a record, give the result).
// Nothing is written for a design without the section.
import { posix } from 'node:path'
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

/**
 * The file of one `app_modules` entry, as a stub that is the app's to write: one function per export that an operation calls, typed as the
 * design says (the arguments and the result of the operation), failing with "is not written yet". Written once, never overwritten.
 */
export function appModuleStub(d: AppDesign, name: string, header: string): string {
  const relative = (m: string): string => {
    const r = posix.relative(posix.dirname(d.app_modules![m]!.path), 'src/record-ops')
    return `${r.startsWith('.') ? r : `./${r}`}.js`
  }
  const code = new Lines()
  const seen = new Set<string>()
  for (const [opName, op] of Object.entries(d.record_ops ?? {})) {
    if (!('module' in op.fn) || op.fn.module !== name || seen.has(op.fn.export)) continue
    seen.add(op.fn.export)
    const fn = op.fn.export
    const args = op.args === undefined ? 'unknown[]' : argsTuple(op.args)
    const r = op.args === undefined ? 'unknown' : resultType(op).replace(/^E$/, 'unknown')
    const fail = `throw new Error(${str(`${fn} is not written yet (module "${name}", used by the operation "${opName}" of record_ops)`)})`
    code.push(`/** YOURS TO WRITE: ${oneLine(op.description)} */`)
    if (op.config !== undefined || op.context === true) {
      // a factory: the operation is made from the design's `config` and/or the context (the clock)
      const made = [op.config !== undefined ? '_config: unknown' : undefined, op.context ? '_context: RecordOpsContext' : undefined].filter((x) => x !== undefined).join(', ')
      code.block(`export function ${fn}(${made}) {`, () => {
        code.push(`return <B>(_record: B, ..._args: ${args}): OpOutcome<B, ${r}> => {`, `  ${fail}`, '}')
      }, '}')
    } else {
      code.block(`export function ${fn}<B>(_record: B, ..._args: ${args}): OpOutcome<B, ${r}> {`, () => code.push(fail), '}')
    }
    code.blank()
  }
  const ctx = code.toString().includes('RecordOpsContext')
  return assemble(header, code.toString(), [type(RT, 'OpOutcome'), ...(ctx ? [type(relative(name), 'RecordOpsContext')] : [])])
}

export function recordOpsFiles(d: AppDesign, header: string, catalogue?: PartCatalogue): SectionFile[] {
  if (!d.record_ops || Object.keys(d.record_ops).length === 0) return []
  const files: SectionFile[] = [{ path: 'src/record-ops.ts', content: recordOpsFile(d, header, catalogue) }]
  for (const [name, mod] of Object.entries(d.app_modules ?? {})) {
    if (Object.values(d.record_ops).some((op) => 'module' in op.fn && op.fn.module === name)) files.push({ path: mod.path, content: appModuleStub(d, name, header), yours: true })
  }
  return files
}

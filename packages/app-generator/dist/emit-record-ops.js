// What a design's `record_ops` become: src/record-ops.ts, a typed table of operations on a stored record, each calling the function its `fn`
// names (an export of a described part, or of an app module the design declares) with the arguments the design declares, and the methods
// over a record store (`parts.article_ops` `createRecordOps`: load, compute, save only when the outcome has a record, give the result).
// Nothing is written for a design without the section.
import { posix } from 'node:path';
import { RT, assemble, lit, type, value } from './section-support.js';
import { customIo } from './emit-custom.js';
import { Lines, oneLine, prop, str } from './text.js';
const argType = (a) => (a.enum ? a.enum.map(str).join(' | ') : a.type === 'string_list' ? 'string[]' : a.type);
/** `[commentId: string, state: 'open' | 'addressed']`: the operation's own arguments, named as the design names them. */
export function argsTuple(args) {
    return `[${args.map((a) => `${a.name}${a.optional ? '?' : ''}: ${argType(a)}`).join(', ')}]`;
}
const resultType = (op) => {
    const r = op.result ?? 'none';
    return r === 'none' ? 'undefined' : r === 'record' ? 'E' : r;
};
/** The import of a function: from the part's package or from the app module (relative to `src/`). */
function importOf(d, catalogue, op) {
    if ('part' in op.fn) {
        const part = catalogue?.parts.find((p) => p.id === op.fn.part);
        return { module: part?.implementation?.import ?? RT, export: op.fn.export };
    }
    const path = d.app_modules[op.fn.module].path;
    const rel = path.replace(/^src\//, './').replace(/\.ts$/, '.js');
    return { module: rel.startsWith('./') ? rel : `../${rel}`, export: op.fn.export };
}
const isDeclaredOp = (op) => 'part' in op.fn && op.fn.export === 'declaredOp';
const usesContext = (op) => isDeclaredOp(op) || op.context === true;
export function recordOpsFile(d, header, catalogue) {
    const ops = Object.entries(d.record_ops);
    const code = new Lines();
    const imports = new Map();
    const local = (op) => {
        const at = importOf(d, catalogue, op);
        const other = imports.get(at.export);
        if (other !== undefined && other !== at.module)
            throw new Error(`record_ops: "${at.export}" is imported from both ${other} and ${at.module}; the generator writes one name per function. Use another export in one of them`);
        imports.set(at.export, at.module);
        return at.export;
    };
    const anyRecord = ops.some(([, op]) => op.result === 'record');
    code.push('/** What the operations need from outside: the clock (for a field set to the time now). */', 'export interface RecordOpsContext {', '  now?: () => string', '}', '');
    code.push('/**', ' * The operations of the design (`record_ops`), each a function of the loaded record and its own arguments that gives what to save and what to', ' * give back. `B` is the record, `E` the entry an operation that picks one gives.', ' */');
    const entries = [];
    for (const [name, op] of ops) {
        const args = argsTuple(op.args ?? []);
        const r = resultType(op);
        const lines = [`/** ${oneLine(op.description)} */`];
        if (isDeclaredOp(op)) {
            lines.push(`${prop(name)}: declaredOp<B, ${args}, ${r}>(${lit(op.config)} as DeclaredRecordOp, context),`);
        }
        else {
            const fn = local(op);
            const made = [op.config !== undefined ? lit(op.config) : undefined, op.context ? 'context' : undefined].filter((x) => x !== undefined);
            const callee = made.length > 0 ? `${fn}(${made.join(', ')})` : fn;
            if (op.args === undefined) {
                lines.push(`${prop(name)}: moduleOp<B>()(${callee}),`);
            }
            else
                lines.push(`${prop(name)}: ${callee} as (record: B, ...args: ${args}) => OpOutcome<B, ${r}> | Promise<OpOutcome<B, ${r}>>,`);
        }
        entries.push(lines);
    }
    code.block(`export function recordOpsTable<B${anyRecord ? ', E = unknown' : ''}>(${ops.some(([, op]) => usesContext(op)) ? 'context: RecordOpsContext = {}' : '_context: RecordOpsContext = {}'}) {`, () => {
        code.block('return {', () => {
            for (const lines of entries)
                code.push(...lines);
        }, '}');
    });
    code.blank();
    code.push('/** The methods of the operations over a record store: each takes the id of the record first, then the operation\'s own arguments, and gives its result. */', `export function createAppRecordOps<B${anyRecord ? ', E = unknown' : ''}>(port: RecordOpsPort<B>, context: RecordOpsContext = {}) {`, `  return createRecordOps<B, ReturnType<typeof recordOpsTable<B${anyRecord ? ', E' : ''}>>>(port, recordOpsTable<B${anyRecord ? ', E' : ''}>(context))`, '}');
    const candidates = [
        value(RT, 'createRecordOps'),
        value(RT, 'declaredOp'),
        value(RT, 'moduleOp'),
        type(RT, 'DeclaredRecordOp'),
        type(RT, 'OpOutcome'),
        type(RT, 'RecordOpsPort'),
        ...[...imports.entries()].map(([name, module]) => value(module, name)),
    ];
    return assemble(header, code.toString(), candidates);
}
/**
 * The file of one `app_modules` entry, as a stub that is the app's to write: one function per export that an operation calls, typed as the
 * design says (the arguments and the result of the operation), failing with "is not written yet". Written once, never overwritten.
 */
export function appModuleStub(d, name, header) {
    const relative = (m) => {
        const r = posix.relative(posix.dirname(d.app_modules[m].path), 'src/record-ops');
        return `${r.startsWith('.') ? r : `./${r}`}.js`;
    };
    const code = new Lines();
    const seen = new Set();
    for (const [actionName, a] of Object.entries(d.custom_actions ?? {})) {
        if (!a.fn || a.fn.module !== name || seen.has(a.fn.export))
            continue;
        seen.add(a.fn.export);
        const io = customIo(a);
        code.push(`/** YOURS TO WRITE: ${oneLine(a.description)} */`);
        code.block(`export function ${a.fn.export}(_input: ${io.input}): ${io.output} | Promise<${io.output}> {`, () => code.push(`throw new Error(${str(`${a.fn.export} is not written yet (module "${name}", used by the action "${actionName}" of custom_actions)`)})`), '}');
        code.blank();
    }
    for (const [opName, op] of Object.entries(d.record_ops ?? {})) {
        if (!('module' in op.fn) || op.fn.module !== name || seen.has(op.fn.export))
            continue;
        seen.add(op.fn.export);
        const fn = op.fn.export;
        const args = op.args === undefined ? 'unknown[]' : argsTuple(op.args);
        const r = op.args === undefined ? 'unknown' : resultType(op).replace(/^E$/, 'unknown');
        const fail = `throw new Error(${str(`${fn} is not written yet (module "${name}", used by the operation "${opName}" of record_ops)`)})`;
        code.push(`/** YOURS TO WRITE: ${oneLine(op.description)} */`);
        if (op.config !== undefined || op.context === true) {
            // a factory: the operation is made from the design's `config` and/or the context (the clock)
            const made = [op.config !== undefined ? '_config: unknown' : undefined, op.context ? '_context: RecordOpsContext' : undefined].filter((x) => x !== undefined).join(', ');
            code.block(`export function ${fn}(${made}) {`, () => {
                code.push(`return <B>(_record: B, ..._args: ${args}): OpOutcome<B, ${r}> => {`, `  ${fail}`, '}');
            }, '}');
        }
        else {
            code.block(`export function ${fn}<B>(_record: B, ..._args: ${args}): OpOutcome<B, ${r}> {`, () => code.push(fail), '}');
        }
        code.blank();
    }
    const ctx = code.toString().includes('RecordOpsContext');
    return assemble(header, code.toString(), [type(RT, 'OpOutcome'), ...(ctx ? [type(relative(name), 'RecordOpsContext')] : [])]);
}
/** An argument that fits a declared one, for a call that fails before the function reads it. */
const placeholder = (a) => (a.enum ? a.enum[0] : a.type === 'string' ? 'x' : a.type === 'number' ? 1 : a.type === 'boolean' ? true : []);
/** The clock of the generated test, which a case may read in its `saved`. */
export const RECORD_OPS_TEST_NOW = '2026-01-01T00:00:00.000Z';
/**
 * test/record-ops.test.ts: each operation run against an in-memory record store. Its declared `cases` (the record, the arguments, the result and
 * the record saved, or a refusal) and, for every operation, a check that a missing record is refused and nothing is saved.
 */
export function recordOpsTestFile(d, header) {
    const ops = Object.entries(d.record_ops);
    const code = new Lines();
    code.push(`const NOW = ${str(RECORD_OPS_TEST_NOW)}`, 'type Rec = Record<string, unknown>', '', '/** One record store in memory: what is saved is kept in `data`, and what is read is a copy of it. */', 'function store(initial: Record<string, Rec>) {', '  const data: Record<string, Rec> = structuredClone(initial)', '  const saved: string[] = []', '  const port: RecordOpsPort<Rec> = {', '    get: async (id) => {', '      const record = data[id]', '      if (!record) throw new Error(`no record ${id}`)', '      return structuredClone(record)', '    },', '    save: async (id, record) => {', '      saved.push(id)', '      data[id] = structuredClone(record)', '    },', '  }', '  return { data, saved, port }', '}', '', '/** The operations of the design as methods taking the record id first. */', 'const methods = (port: RecordOpsPort<Rec>) => createAppRecordOps<Rec>(port, { now: () => NOW }) as unknown as Record<string, (id: string, ...args: unknown[]) => Promise<unknown>>', '');
    code.block("describe('the record operations of the design', () => {", () => {
        code.push(`it('has the operations of the design, each a method of the table', () => {`, `  expect(Object.keys(recordOpsTable<Rec>({ now: () => NOW }))).toEqual(${lit(ops.map(([n]) => n))})`, `  expect(Object.keys(methods(store({}).port))).toEqual(${lit(ops.map(([n]) => n))})`, '})');
        for (const [name, op] of ops) {
            code.blank();
            code.block(`describe(${str(name)}, () => {`, () => {
                const placeholders = (op.args ?? []).filter((a) => !a.optional).map(placeholder);
                code.push(`it('refuses a record that is not there and saves nothing', async () => {`, '  const s = store({})', `  await expect(methods(s.port)[${str(name)}]!('missing'${placeholders.map((p) => `, ${lit(p)}`).join('')})).rejects.toThrow('no record missing')`, '  expect(s.saved).toEqual([])', '})');
                for (const c of op.cases ?? []) {
                    code.blank();
                    const args = (c.args ?? []).map((a) => `, ${lit(a)}`).join('');
                    code.block(`it(${str(c.name)}, async () => {`, () => {
                        code.push(`const s = store({ r1: ${lit(c.record)} })`);
                        if (c.error !== undefined) {
                            code.push(`await expect(methods(s.port)[${str(name)}]!('r1'${args})).rejects.toThrow(${str(c.error)})`, 'expect(s.saved).toEqual([])', `expect(s.data.r1).toEqual(${lit(c.record)})`);
                            return;
                        }
                        code.push(`const result = await methods(s.port)[${str(name)}]!('r1'${args})`);
                        if (c.result !== undefined)
                            code.push(`expect(result).toEqual(${lit(c.result)})`);
                        else
                            code.push('void result');
                        if (c.saved === null)
                            code.push('expect(s.saved).toEqual([])', `expect(s.data.r1).toEqual(${lit(c.record)})`);
                        else if (c.saved !== undefined)
                            code.push(`expect(s.data.r1).toEqual(${lit(c.saved)})`, "expect(s.saved).toEqual(['r1'])");
                    }, '})');
                }
            }, '})');
        }
    }, '})');
    const pre = '\n// The operations of the design (`record_ops`) run over an in-memory record store: its declared cases, and a missing record for each operation.\n';
    return assemble(header, `${pre.trim()}\n\n${code.toString()}`, [value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value('../src/record-ops.js', 'createAppRecordOps'), value('../src/record-ops.js', 'recordOpsTable'), type(RT, 'RecordOpsPort')]);
}
export function recordOpsFiles(d, header, catalogue) {
    const ops = Object.values(d.record_ops ?? {});
    const files = ops.length
        ? [
            { path: 'src/record-ops.ts', content: recordOpsFile(d, header, catalogue) },
            { path: 'test/record-ops.test.ts', content: recordOpsTestFile(d, header) },
        ]
        : [];
    // a module is written (as a stub) when an operation or a custom action calls it
    for (const [name, mod] of Object.entries(d.app_modules ?? {})) {
        const called = ops.some((op) => 'module' in op.fn && op.fn.module === name) || Object.values(d.custom_actions ?? {}).some((a) => a.fn?.module === name);
        if (called)
            files.push({ path: mod.path, content: appModuleStub(d, name, header), yours: true });
    }
    return files;
}

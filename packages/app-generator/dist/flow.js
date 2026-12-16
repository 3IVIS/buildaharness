import { junkCallLines, mailActionImports, mailboxDep, readsMail } from './emit-mail-judgement.js';
import { compileMailDecisionAction, mailDecisionOf } from './emit-mail-decisions.js';
import { Lines, importsUsed, camel, member, oneLine, pascal, prop, sentence, str } from './text.js';
const DOCUMENT_REF = 'DocumentRef';
const SKIPPED_PATHS = '{ path: string; reason: string }[]';
const SKIPPED_IDS = '{ id: string; reason: string }[]';
const STATUS = "'complete' | 'stopped' | 'aborted' | 'budget_exhausted' | 'spend_cap'";
const STATE_REF = /^\$\.state\.(.+)$/;
const isOptionalType = (ts) => ts.endsWith('| undefined');
export function compileAction(m, name, action, header) {
    if (mailDecisionOf(m, action))
        return compileMailDecisionAction(m, name, action, header);
    const flow = action.flow;
    const nodes = flow.nodes;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const next = new Map();
    for (const e of flow.edges)
        next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
    const targetsOf = (n) => (n.type === 'condition' ? [n.branches[0].target, n.default_target] : (next.get(n.id) ?? []));
    const hasCondition = nodes.some((n) => n.type === 'condition');
    const input = nodes.find((n) => n.type === 'input');
    // where the two sides of an if/else meet: the first node (in flow order) that both can reach
    const order = [];
    const seen = new Set();
    const visit = (id) => {
        if (seen.has(id))
            return;
        seen.add(id);
        for (const t of targetsOf(byId.get(id)))
            visit(t);
        order.unshift(id);
    };
    visit(input.id);
    const reachable = (id, into = new Set()) => {
        if (into.has(id))
            return into;
        into.add(id);
        for (const t of targetsOf(byId.get(id)))
            reachable(t, into);
        return into;
    };
    const decision = action.decision ? m.d.decisions?.[action.decision] : undefined;
    const move = decision?.operation === 'move' ? m.moves.get(action.decision) : undefined;
    const undoOf = decision?.operation === 'undo' ? m.moves.get(decision.of) : undefined;
    // -- two passes: the first learns each key's type and how often it is written and read, the second writes the code ---------------
    const info = new Map();
    const writes = new Map();
    const reads = new Set();
    /** A transform's source is read only if its target is. */
    const copies = [];
    const deps = new Map();
    const needDep = (key, type, wire) => {
        deps.set(key, { key, type, ...(wire ? { wire } : {}) });
        return `deps.${key}`;
    };
    const hoisted = (key) => hasCondition || (writes.get(key) ?? 0) > 1;
    function emit(pass) {
        let out = new Lines();
        const names = new Set(Object.keys((flow.state_schema.properties ?? {})));
        const fresh = (base) => {
            let n = base;
            for (let i = 2; names.has(n); i++)
                n = `${base}${i}`;
            names.add(n);
            return n;
        };
        const read = (ref) => {
            const key = STATE_REF.exec(ref)[1];
            reads.add(key);
            return key;
        };
        const write = (key, expr, ts, role, of) => {
            if (pass === 1) {
                writes.set(key, (writes.get(key) ?? 0) + 1);
                if (!info.has(key))
                    info.set(key, { key, ts, role, ...(of ? { of } : {}) });
                return;
            }
            if (reads.has(key))
                out.push(hoisted(key) ? `${key} = ${expr}` : `const ${key} = ${expr}`);
        };
        const emitNode = (n) => {
            if (n.type === 'input') {
                const required = new Set(n.output_schema?.required ?? []);
                for (const [key, p] of Object.entries(n.output_schema?.properties ?? {})) {
                    const base = p.enum ? p.enum.map(str).join(' | ') : p.type === 'integer' ? 'number' : p.type;
                    write(key, `input.${key}`, required.has(key) ? base : `${base} | undefined`, 'input');
                }
            }
            else if (n.type === 'transform') {
                for (const pair of n.mapping ?? []) {
                    const from = STATE_REF.exec(pair.from)[1];
                    const to = STATE_REF.exec(pair.to)[1];
                    if (pass === 1)
                        copies.push([from, to]);
                    const source = info.get(from);
                    write(to, from, source?.ts ?? 'unknown', source?.role ?? 'input', source?.of);
                }
            }
            else if (n.type === 'registered_node') {
                if (n.node_id === 'parts.documents')
                    listStep(n);
                else if (n.node_id === 'parts.judge_batch')
                    judgeStep(n);
                else if (n.node_id === 'parts.report_file')
                    reportStep(n);
            }
        };
        function listStep(n) {
            const port = String(n.config?.port);
            const mapped = n.output_map ?? {};
            const folder = needDep(m.ports.get(port).folderFn, 'DocumentFolder');
            const used = Object.values(mapped).some((key) => pass === 1 || reads.has(key));
            if (pass === 2)
                out.push(`// ${oneLine(n.id)}: the documents of the folder "${port}", and what was left out (parts.documents, listDocuments)`);
            const listed = pass === 2 && used ? fresh('listing') : '';
            if (pass === 2)
                out.push(used ? `const ${listed} = await listDocuments(${folder})` : `await listDocuments(${folder})`);
            for (const [field, key] of Object.entries(mapped)) {
                if (field === 'documents')
                    write(key, `${listed}.documents`, `${DOCUMENT_REF}[]`, 'documents', port);
                else if (field === 'skipped')
                    write(key, `${listed}.skipped`, SKIPPED_PATHS, 'listSkipped');
                else if (field === 'truncated')
                    write(key, `${listed}.truncated`, 'string | undefined', 'listTruncated');
            }
        }
        function judgeStep(n) {
            const j = m.judgements.get(String(n.config?.judgement));
            const mail = readsMail(j);
            // over a mailbox the judgement lists its own threads (behind the privacy gate); over a folder the items come from an earlier listing
            const items = mail ? '' : read(n.input_map.items);
            const again = n.input_map?.again ? read(n.input_map.again) : undefined;
            const folder = mail ? '' : needDep(m.ports.get(j.def.source.port).folderFn, 'DocumentFolder');
            const box = mail ? mailboxDep(j.def.source.port, m.d.ports[j.def.source.port].read_setting) : undefined;
            const openBox = box ? needDep(box.key, box.type, box.wire) : '';
            const ask = needDep(j.ask, 'TextModel');
            const store = needDep(`${camel(j.def.records)}Store`, `RecordStore<${j.recordType}>`);
            const ready = needDep('ready', '() => Promise<void>');
            const used = Object.values(n.output_map ?? {}).some((key) => pass === 1 || reads.has(key));
            const result = pass === 2 && used ? fresh('judged') : '';
            if (pass === 2) {
                out.push(`// ${oneLine(n.id)}: judge the ${mail ? 'mail threads' : 'documents'}, ${j.def.batch_size ?? 20} to a model call (parts.judge_batch, ${mail ? 'judgeBatchFrom' : 'judgeBatch'})`);
                out.push(`await ${ready}()`);
                if (mail && j.def.junk) {
                    const mailbox = fresh('mailbox');
                    const storeOf = (o) => needDep(`${camel(o.def.records)}Store`, `RecordStore<${o.recordType}>`);
                    const [first, ...rest] = junkCallLines({ j, judgements: m.judgements, mailbox, ask, store, storeOf, ...(again ? { again } : {}) });
                    out.push(`const ${mailbox} = ${openBox}()`, `${used ? `const ${result} = ` : ''}${first}`);
                    out.indent();
                    for (const line of rest.slice(0, -1))
                        out.push(line.replace(/^ {2}/, ''));
                    out.dedent();
                    out.push(rest[rest.length - 1]);
                }
                else {
                    if (mail) {
                        const mailbox = fresh('mailbox');
                        out.push(`const ${mailbox} = ${openBox}()`, `${used ? `const ${result} = ` : ''}await judgeBatchFrom(${mailbox}, ${j.fn}(${mailbox}), {`);
                    }
                    else
                        out.push(`${used ? `const ${result} = ` : ''}await judgeBatch(${items}, ${j.fn}(${folder}), {`);
                    out.indent();
                    out.push(`ask: ${ask},`, `store: ${store},`);
                    if (j.def.batch_size !== undefined)
                        out.push(`batchSize: ${j.constant}.batchSize,`);
                    if (j.def.concurrency !== undefined)
                        out.push(`concurrency: ${j.constant}.concurrency,`);
                    if (mail && j.def.chunk_before_render)
                        out.push('chunkBeforeRender: true,');
                    if (again)
                        out.push(`...(${again} ? { again${again === 'again' ? '' : `: ${again}`} } : {}),`);
                    out.push('shouldStop: ctx.shouldStop,', 'signal: ctx.signal,', `progress: { label: ${str(`Judging ${sentence(j.name)}`)}, emit: ctx.progress },`);
                    out.dedent();
                    out.push('})');
                }
            }
            const outs = {
                status: [`${result}.status`, STATUS, 'judgeStatus'],
                written: [`${result}.written.map((w) => w.record)`, `${j.recordType}[]`, 'judgeWritten'],
                settled: [`${result}.settled`, 'string[]', 'judgeSettled'],
                alreadyDone: [`${result}.alreadyDone`, 'string[]', 'judgeAlreadyDone'],
                skipped: [`${result}.skipped`, SKIPPED_IDS, 'judgeNotJudged'],
                unanswered: [`${result}.unanswered`, 'string[]', 'judgeUnanswered'],
                failed: [`${result}.failed`, 'string[]', 'judgeFailed'],
                notAsked: [`${result}.notAsked`, 'string[]', 'judgeNotAsked'],
                failedCalls: [`${result}.failedCalls`, 'number', 'judgeFailedCalls'],
                firstError: [`${result}.firstError`, 'JudgeError | undefined', 'judgeFirstError'],
            };
            for (const [field, key] of Object.entries(n.output_map ?? {})) {
                const [expr, ts, role] = outs[field];
                write(key, expr, ts, role, j.name);
            }
        }
        function reportStep(n) {
            const c = n.config ?? {};
            const j = m.judgements.get(String(c.judgement));
            const items = read(n.input_map.items);
            const folder = needDep(m.ports.get(j.def.source.port).folderFn, 'DocumentFolder');
            const store = needDep(`${camel(j.def.records)}Store`, `RecordStore<${j.recordType}>`);
            const fs = needDep('fs', 'FsBackend');
            const setting = (key) => needDep(`setting${pascal(key)}`, m.d.settings[key].default === undefined ? 'string | undefined' : 'string', member('config', key));
            const folderValue = setting(String(c.folder_setting));
            const fileValue = setting(String(c.file_setting));
            const used = Object.values(n.output_map ?? {}).some((key) => pass === 1 || reads.has(key));
            const result = pass === 2 && used ? fresh('reported') : '';
            if (pass === 2) {
                const dir = fresh('reportFolder');
                const file = fresh('reportFile');
                out.push(`// ${oneLine(n.id)}: one report file from the kept answers of ${str(j.name)}, written by the app (parts.report_file, writeReport)`);
                out.push(`const ${dir} = ${folderValue}`, `if (!${dir}) throw new AppActionError(${str(`No folder is set (${String(c.folder_setting)}). Set it with: config set ${String(c.folder_setting)} <path>`)})`);
                out.push(`const ${file} = ${fileValue}`, `if (!${file}) throw new AppActionError(${str(`No report file name is set (${String(c.file_setting)}). Set it with: config set ${String(c.file_setting)} <name>`)})`);
                out.push(`${used ? `const ${result} = ` : ''}await writeReport(${items}, documentJudgeParts(${folder}), ${store}, {`);
                out.indent();
                out.push(`fs: ${fs},`, `folder: ${dir},`, `fileName: ${file},`, `title: ${str(String(c.title))},`);
                if (c.group_by !== undefined)
                    out.push(`groupBy: ${str(String(c.group_by))},`);
                if (c.items_field !== undefined)
                    out.push(`itemsField: ${str(String(c.items_field))},`);
                out.dedent();
                out.push('})');
            }
            const outs = {
                written: [`${result}.written`, 'string', 'reportWritten'],
                answered: [`${result}.answered`, 'number', 'reportAnswered'],
                listed: [`${result}.listed`, 'number', 'reportListed'],
                unanswered: [`${result}.unanswered`, 'number', 'reportUnanswered'],
                groups: [`${result}.groups`, 'number', 'reportOther'],
                atomic: [`${result}.atomic`, 'boolean', 'reportOther'],
                truncated: [`${result}.truncated`, 'boolean', 'reportTruncated'],
            };
            for (const [field, key] of Object.entries(n.output_map ?? {})) {
                const [expr, ts, role] = outs[field];
                write(key, expr, ts, role, j.name);
            }
        }
        /** From `startId` up to `stop` (not included), or to the output. */
        const sequence = (startId, stop) => {
            let cur = startId;
            while (cur !== undefined && cur !== stop) {
                const n = byId.get(cur);
                if (n.type === 'output')
                    return;
                if (n.type !== 'condition') {
                    emitNode(n);
                    cur = (next.get(cur) ?? [])[0];
                    continue;
                }
                const [thenId, elseId] = [n.branches[0].target, n.default_target];
                const common = reachable(thenId);
                const other = reachable(elseId);
                const join = order.find((id) => common.has(id) && other.has(id));
                const parsed = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*(.+)$/.exec(n.branches[0].condition.expr);
                const key = read(`$.state.${parsed[1]}`);
                const literal = /^['"]/.test(parsed[3]) ? str(parsed[3].slice(1, -1)) : parsed[3];
                const side = (id) => {
                    const saved = out;
                    out = new Lines();
                    sequence(id, join);
                    const text = out.toString();
                    out = saved;
                    return text;
                };
                const thenCode = side(thenId);
                const elseCode = side(elseId);
                if (pass === 2 && (thenCode || elseCode)) {
                    const equal = parsed[2] === '==';
                    // an empty side is left out, by turning the test round
                    const flip = !thenCode;
                    const operator = (equal !== flip ? '===' : '!==');
                    out.push(`if (${key} ${operator} ${literal}) {`);
                    out.indent();
                    out.push(flip ? elseCode : thenCode);
                    out.dedent();
                    if (thenCode && elseCode) {
                        out.push('} else {');
                        out.indent();
                        out.push(elseCode);
                        out.dedent();
                    }
                    out.push('}');
                }
                cur = join;
            }
        };
        sequence(input.id, undefined);
        return out;
    }
    emit(1);
    for (const key of action.returns ?? [])
        reads.add(key);
    if (move)
        reads.add(move.def.plan.from_state);
    // a copy's source is needed only when its target is; chains settle by repeating
    for (let before = -1; before !== reads.size;) {
        before = reads.size;
        for (const [from, to] of copies)
            if (reads.has(to))
                reads.add(from);
    }
    const body = emit(2);
    const returned = (action.returns ?? []).map((key) => {
        const k = info.get(key);
        return { ...k, optional: isOptionalType(k.ts) };
    });
    const resultFields = returned.map((r) => {
        const ts = r.role === 'documents' ? '{ id: string; size: number }[]' : r.optional ? r.ts.replace(/ \| undefined$/, '') : r.ts;
        return `${prop(r.key)}${r.optional ? '?' : ''}: ${ts}`;
    });
    const resultValues = returned.map((r) => {
        if (r.role === 'documents')
            return `${prop(r.key)}: ${r.key}.map((d) => ({ id: d.id, size: d.size }))`;
        if (r.optional)
            return `...(${r.key} !== undefined ? { ${r.key} } : {})`;
        return prop(r.key) === r.key ? r.key : `${prop(r.key)}: ${r.key}`;
    });
    const more = resultValues.length ? `, ${resultValues.join(', ')}` : '';
    // -- the end of the action: nothing, or the plan of a decision ------------------------------------------------------------------
    const tail = new Lines();
    const planFields = [];
    if (move) {
        const folder = needDep(m.ports.get(move.def.port).folderFn, 'DocumentFolder');
        const store = needDep(`${camel(move.def.plan.records)}Store`, `RecordStore<${move.judgement.recordType}>`);
        const mover = needDep(move.mover, 'FileMover');
        const w = move.def.plan.where;
        tail.push(`// decision ${str(move.name)}: plan it from the documents listed above and put it up for a person. Nothing moves yet.`);
        tail.push('// Only an answer about the file as it is now counts: a changed file is judged again first.');
        tail.push('const current = await judgedRecords(');
        tail.indent();
        tail.push(`${move.def.plan.from_state}.filter((d) => !d.id.startsWith(${str(move.destinationDir)})),`, `documentJudgeParts(${folder}),`, `${store},`);
        tail.dedent();
        tail.push(')');
        tail.push('const wanted = current');
        tail.indent();
        tail.push(`.filter((j) => ${member('j.record', w.field)} === ${typeof w.equals === 'string' ? str(w.equals) : String(w.equals)})`, `.map((j) => ({ from: j.id, to: ${str(move.destinationDir)} + j.id }))`);
        tail.dedent();
        tail.push('// The mover keeps the moves it would stage, says why it refused the others, and holds back what is over its limit.');
        tail.push(`const plan = await ${mover}.planMoves(wanted)`);
        tail.push('const notPlanned = plan.refused.map((r) => ({ id: r.from, reason: r.reason }))');
        tail.push('if (plan.moves.length === 0) {');
        tail.indent();
        const none = `No judged document has ${w.field} ${JSON.stringify(w.equals)}, or none is left to move.`;
        tail.push(`return { staged: false, count: 0, waiting: 0, notPlanned, reason: ${str(none)}${more} }`);
        tail.dedent();
        tail.push('}');
        tail.push(`await ctx.stage(${str(move.name)}, { moves: plan.moves })`);
        tail.push(`return { staged: true, count: plan.moves.length, waiting: plan.later.length, notPlanned${more} }`);
        planFields.push('/** True when a decision is waiting for a person. Nothing has moved. */', 'staged: boolean', 'count: number', '/** Planned documents beyond the most one move takes: the next run plans them. */', 'waiting: number', '/** Documents that match but cannot be planned, with why. */', 'notPlanned: { id: string; reason: string }[]', 'reason?: string');
    }
    else if (undoOf) {
        const mover = needDep(undoOf.mover, 'FileMover');
        tail.push(`// decision ${str(action.decision)}: put the last ${str(undoOf.name)} back, once a person approves. Nothing moves yet.`);
        tail.push(`const last = await ${mover}.log.latestUndoable()`);
        tail.push(`if (!last) return { staged: false, reason: ${str(`There is no ${undoOf.name} to undo.`)}${more} }`);
        tail.push(`await ctx.stage(${str(action.decision)}, { actionId: last.actionId })`);
        tail.push(`return { staged: true${more} }`);
        planFields.push('staged: boolean', 'reason?: string');
    }
    else {
        tail.push(resultValues.length ? `return { ${resultValues.join(', ')} }` : 'return {}');
    }
    // -- the module --------------------------------------------------------------------------------------------------------------
    const Pascal = pascal(name);
    const resultType = `${Pascal}Result`;
    const depList = [...deps.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    const inputProps = (input.output_schema?.properties ?? {});
    const required = new Set(input.output_schema?.required ?? []);
    const zodOf = (key) => {
        const p = inputProps[key];
        const base = p.enum ? `z.enum([${p.enum.map(str).join(', ')}])` : p.type === 'integer' ? 'z.number().int()' : `z.${p.type}()`;
        return required.has(key) ? base : `${base}.optional()`;
    };
    const zodInput = Object.keys(inputProps).length ? `z.object({ ${Object.keys(inputProps).map((k) => `${prop(k)}: ${zodOf(k)}`).join(', ')} }).strict()` : 'z.object({}).strict()';
    const code = new Lines();
    code.push(`const Input = ${zodInput}`, '');
    if (depList.length) {
        code.push(`export interface ${Pascal}Deps {`);
        code.indent();
        for (const d of depList)
            code.push(`${d.key}: ${d.type}`);
        code.dedent();
        code.push('}', '');
    }
    code.push(`/** What the action gives back: the keys its design returns${move || undoOf ? ', and what its decision says' : ''}. */`);
    const fields = [...planFields, ...resultFields];
    if (fields.length === 0)
        code.push(`export type ${resultType} = Record<string, never>`);
    else
        code.block(`export interface ${resultType} {`, () => code.push(...fields));
    code.blank();
    if (action.description)
        code.push(`/** ${oneLine(action.description)} */`);
    const runBody = new Lines();
    for (const [key, k] of info)
        if (reads.has(key) && hoisted(key))
            runBody.push(`let ${key}!: ${k.ts}`);
    for (const part of [body.toString(), tail.toString()])
        if (part)
            runBody.push(part);
    const text = runBody.toString();
    const usesInput = /(?<![\w$.])input\./.test(text);
    const usesCtx = /(?<![\w$.])ctx\./.test(text);
    const params = usesCtx ? `${usesInput ? 'input' : '_input'}, ctx` : usesInput ? 'input' : '';
    code.block(`export function ${camel(name)}(${depList.length ? `deps: ${Pascal}Deps` : ''}): ActionSpec<z.infer<typeof Input>, ${resultType}> {`, () => {
        code.block('return {', () => {
            code.push('input: Input,', `stop: ${str(action.stop)},`, 'takesMessages: false,');
            code.block(`async run(${params}) {`, () => code.push(text), '},');
        });
    });
    const candidates = [
        { module: 'zod', name: 'z' },
        { module: '@buildaharness/runtime', name: 'ActionSpec', type: true },
        { module: '@buildaharness/runtime', name: 'listDocuments' },
        { module: '@buildaharness/runtime', name: 'judgeBatch' },
        ...mailActionImports,
        { module: '@buildaharness/runtime', name: 'judgedRecords' },
        { module: '@buildaharness/runtime', name: 'writeReport' },
        { module: '@buildaharness/runtime', name: 'AppActionError' },
        { module: '@buildaharness/runtime', name: 'FsBackend', type: true },
        { module: '@buildaharness/runtime', name: 'documentJudgeParts' },
        { module: '@buildaharness/runtime', name: 'DocumentFolder', type: true },
        { module: '@buildaharness/runtime', name: 'DocumentRef', type: true },
        { module: '@buildaharness/runtime', name: 'FileMover', type: true },
        { module: '@buildaharness/runtime', name: 'JudgeError', type: true },
        { module: '@buildaharness/runtime', name: 'RecordStore', type: true },
        { module: '@buildaharness/runtime', name: 'TextModel', type: true },
        ...[...m.judgements.values()].flatMap((j) => [
            { module: `../judgements/${j.file}.js`, name: j.fn },
            { module: `../judgements/${j.file}.js`, name: j.constant },
            { module: `../judgements/${j.file}.js`, name: j.recordType, type: true },
        ]),
    ];
    const imports = importsUsed(code.toString(), candidates);
    const inputOf = (input.output_schema?.properties ?? {});
    return {
        name,
        ...(action.description ? { description: action.description } : {}),
        stop: action.stop,
        inputs: inputOf,
        file: `actions/${name}.ts`,
        fn: camel(name),
        Pascal,
        deps: depList,
        returns: returned,
        ...(decision && action.decision ? { decision: { operation: decision.operation, name: action.decision } } : {}),
        text: `${header}\n\n${imports.render()}\n\n${code.toString()}\n`,
    };
}

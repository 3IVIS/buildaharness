import { camel, kebab, pascal, RESERVED, upperSnake } from './text.js';
/** The design cannot be turned into a project. Carries every problem found, each with its place in the design. */
export class GeneratorError extends Error {
    issues;
    constructor(headline, issues) {
        super(`${headline}\n${issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
        this.name = 'GeneratorError';
        this.issues = issues;
    }
}
/** Backends the generated model client can be built for without more input. */
export const GENERATABLE_BACKENDS = ['anthropic', 'openai', 'openrouter', 'deepseek'];
export function buildModel(d) {
    const ports = new Map();
    for (const [name, port] of Object.entries(d.ports ?? {})) {
        if (port.kind === 'folder')
            ports.set(name, { name, port, folderFn: `${camel(name)}Folder`, rootFn: `${camel(name)}Root`, limits: upperSnake(name) });
    }
    const judgements = new Map();
    for (const [name, def] of Object.entries(d.judgements ?? {})) {
        judgements.set(name, {
            name,
            def,
            fn: camel(name),
            constant: upperSnake(name),
            entryType: `${pascal(name)}Entry`,
            recordType: `${pascal(name)}Record`,
            ask: `ask${pascal(name)}`,
            file: kebab(name),
            callType: kebab(name),
            ...(d.ports?.[def.source.port]?.kind === 'mailbox' ? { mailbox: def.source.port } : {}),
        });
    }
    const moves = new Map();
    const undos = new Map();
    const mails = new Map();
    for (const [name, dec] of Object.entries(d.decisions ?? {})) {
        if (dec.operation === 'write' || dec.operation === 'shell' || dec.operation === 'email' || dec.operation === 'rename')
            continue; // Chat's held actions: src/chat-approvals.ts
        if (dec.operation !== 'move' && dec.operation !== 'undo') {
            mails.set(name, dec);
            continue;
        }
        if (dec.operation === 'undo') {
            undos.set(name, dec);
            continue;
        }
        const judgement = [...judgements.values()].find((j) => j.def.records === dec.plan.records);
        if (!judgement)
            continue; // the validator refuses this
        moves.set(name, {
            name,
            def: dec,
            mover: `${camel(name)}Mover`,
            create: `create${pascal(name)}Mover`,
            constant: upperSnake(name),
            file: kebab(name),
            judgement,
            destinationDir: dec.plan.to.slice(0, dec.plan.to.length - '{id}'.length),
        });
    }
    for (const [name, undo] of undos) {
        const move = moves.get(undo.of);
        if (move)
            move.undoName = name;
    }
    return {
        d,
        ports,
        judgements,
        moves,
        undos,
        mails,
        hasModel: judgements.size > 0 || d.chat_app !== undefined || Object.keys(d.judges ?? {}).length > 0,
        usesMailbox: [...judgements.values()].some((j) => j.mailbox !== undefined) || mails.size > 0,
        hasDecisions: moves.size + undos.size + mails.size > 0,
        usesBytes: [...moves.values()].some((m) => m.def.fingerprint === 'bytes'),
        features: d.features ?? [],
        hasFeatures: (d.features ?? []).length > 0,
    };
}
/** The names a flow's state keys must not take: JavaScript words, and what generated action code uses itself. */
export const TAKEN_BY_CODE = new Set([
    'input', 'ctx', 'deps', 'z', 'Input', 'returned', 'plan', 'wanted', 'current', 'last', 'DocumentRef', 'listDocuments', 'judgeBatch',
    'judgedRecords', 'judgeBatchFrom', 'MailThreadItems', 'documentJudgeParts', 'ActionSpec', 'AppActionContext', 'RecordStore', 'FileMover', 'TextModel', 'DocumentFolder',
    'JudgeError', 'JudgeStatus', 'writeReport', 'buildReport', 'AppActionError', 'FsBackend', 'IDENTITY', 'Promise', 'Object', 'Array', 'Number', 'String', 'Boolean', 'Record', 'Map', 'Set', 'JSON', 'Math',
]);
/** Problems only this generator has (the validator has already passed). Throws one error naming all of them. */
export function refuseWhatCannotBeGenerated(m) {
    const issues = [];
    const bad = (path, message) => void issues.push({ path, message });
    const d = m.d;
    for (const [name, port] of Object.entries(d.ports ?? {})) {
        if (port.kind === 'extractor')
            bad(`ports.${name}`, 'an extractor (Word, PDF) is platform code written by hand; the generator would have to leave a gap in the project. Remove it, or write the app by hand.');
        else if (port.kind === 'folder' && port.extractors?.length)
            bad(`ports.${name}.extractors`, 'readers for Word and PDF are not generated yet');
    }
    for (const name of Object.keys(d.app_steps ?? {}))
        bad(`app_steps.${name}`, 'a hand-written step is not generated in this version (it would be a stub that throws). Use shared parts, or write this step in the app by hand.');
    if (d.model) {
        for (const [i, b] of d.model.backends.entries()) {
            if (!GENERATABLE_BACKENDS.includes(b))
                bad(`model.backends[${i}]`, `"${b}" needs more than a key (a proxy address or the claude program); the generated model client takes ${GENERATABLE_BACKENDS.join(', ')}`);
        }
    }
    const usersOfRecord = new Map();
    for (const j of m.judgements.values())
        usersOfRecord.set(j.def.records, [...(usersOfRecord.get(j.def.records) ?? []), j.name]);
    for (const [record, users] of usersOfRecord) {
        if (users.length > 1)
            bad(`records.${record}`, `kept by more than one judgement (${users.join(', ')}); give each its own record store`);
    }
    for (const name of m.moves.keys()) {
        const users = Object.entries(d.actions).filter(([, a]) => a.decision === name);
        if (users.length > 1)
            bad(`decisions.${name}`, `staged by more than one action (${users.map(([n]) => n).join(', ')}); a decision is staged by one`);
    }
    for (const [name, undo] of m.undos) {
        const users = Object.entries(d.actions).filter(([, a]) => a.decision === name);
        if (users.length > 1)
            bad(`decisions.${name}`, `staged by more than one action (${users.map(([n]) => n).join(', ')}); a decision is staged by one`);
        if (!m.moves.has(undo.of))
            bad(`decisions.${name}.of`, `"${undo.of}" is not a move this version can generate`);
    }
    // names the generated code would give two things
    const seen = new Map();
    const claim = (identifier, path) => {
        if (RESERVED.has(identifier))
            bad(path, `"${identifier}" is a reserved word in generated code. Choose another name.`);
        const other = seen.get(identifier);
        if (other)
            bad(path, `makes the name "${identifier}", which "${other}" already makes in the generated code. Rename one.`);
        else
            seen.set(identifier, path);
    };
    for (const p of m.ports.values()) {
        claim(p.folderFn, `ports.${p.name}`);
        claim(p.rootFn, `ports.${p.name}`);
        claim(p.limits, `ports.${p.name}`);
    }
    for (const j of m.judgements.values()) {
        claim(j.fn, `judgements.${j.name}`);
        claim(j.constant, `judgements.${j.name}`);
        claim(j.entryType, `judgements.${j.name}`);
        claim(j.recordType, `judgements.${j.name}`);
    }
    for (const mv of m.moves.values()) {
        claim(mv.create, `decisions.${mv.name}`);
        claim(mv.constant, `decisions.${mv.name}`);
    }
    if (m.hasFeatures)
        for (const name of ['needing', 'createAppFeatures', 'FEATURES', 'featureLines', 'featuresCommand', 'loadFeatureSet'])
            claim(`action:${name}`, 'features');
    for (const [name] of Object.entries(d.actions))
        claim(`action:${camel(name)}`, `actions.${name}`);
    for (const [name] of Object.entries(d.custom_actions ?? {}))
        claim(`action:${camel(name)}`, `custom_actions.${name}`);
    const fileNames = new Map();
    const file = (kind, name, path) => {
        const key = `${kind}/${kebab(name)}`;
        const other = fileNames.get(key);
        if (other)
            bad(path, `would be written to the same file as "${other}" (${key}.ts). Rename one.`);
        else
            fileNames.set(key, path);
    };
    for (const j of m.judgements.values())
        file('judgements', j.name, `judgements.${j.name}`);
    for (const mv of m.moves.values())
        file('decisions', mv.name, `decisions.${mv.name}`);
    for (const name of Object.keys(d.actions))
        file('actions', name, `actions.${name}`);
    for (const name of Object.keys(d.custom_actions ?? {}))
        file('actions', name, `custom_actions.${name}`);
    // state keys of flows
    for (const [name, action] of Object.entries(d.actions)) {
        const props = Object.keys((action.flow.state_schema?.properties ?? {}));
        for (const key of props) {
            if (RESERVED.has(key) || TAKEN_BY_CODE.has(key))
                bad(`actions.${name}.flow.state_schema.properties.${key}`, `"${key}" is a name the generated code uses itself. Rename the state key.`);
        }
        const outputs = action.flow.nodes.filter((n) => n.type === 'output');
        if (outputs.length !== 1)
            bad(`actions.${name}.flow.nodes`, `has ${outputs.length} output nodes; a generated action ends in one. Send every path to the same output.`);
    }
    if (issues.length)
        throw new GeneratorError('The design cannot be generated:', issues);
}

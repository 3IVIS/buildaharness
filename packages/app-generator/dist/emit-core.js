// The parts of the project that come straight from the design's tables: identity, settings, ports, the model, judgements,
// decisions and the wiring of the app. Design text enters the code only through `str` and the name functions of text.ts.
import { wiresTexts } from './emit-write-parts.js';
import { neededFeatures } from './emit-features.js';
import { MAIL_DECISIONS_IMPORT, changeLogExposed, mailApprovalsImport, mailApprovalsKinds, mailApprovalsParam, mailDecisionsLine } from './emit-mail-decisions.js';
import { MAIL_JUDGEMENT_PARTS, clockParam, mailJudgePartsLine, mailJudgementImports, mailJudgementSignature, normalisedLine, pinnedOption, readsMail, recordFieldLines, recordFieldTypes } from './emit-mail-judgement.js';
import { Lines, camel, importsUsed, longString, member, pascal, prop, str } from './text.js';
const RUNTIME = '@buildaharness/runtime';
const NODE = '@buildaharness/app-node';
const finish = (header, code, candidates) => {
    const imports = importsUsed(code, candidates).render();
    return `${header}\n\n${imports ? `${imports}\n\n` : ''}${code}\n`;
};
const rt = (name, type = false) => ({ module: RUNTIME, name, type });
export function identityFile(m, header) {
    const i = m.d.identity;
    const legacy = i.legacy ? Object.entries(i.legacy).map(([k, v]) => `${k}: ${str(v)}`).join(', ') : '';
    const extra = `${i.homepage ? `, homepage: ${str(i.homepage)}` : ''}${i.legacy ? `, legacy: { ${legacy} }` : ''}`;
    const code = `export const IDENTITY: AppIdentity = { id: ${str(i.id)}, name: ${str(i.name)}, version: ${str(i.version)}, envPrefix: ${str(i.envPrefix)}${extra} }`;
    return finish(header, code, [rt('AppIdentity', true)]);
}
// -- settings ------------------------------------------------------------------------------------------------------------------
export function settingType(m, key, s) {
    switch (s.type) {
        case 'string':
            return 'string';
        case 'number':
        case 'positive':
            return 'number';
        case 'boolean':
            return 'boolean';
        case 'list':
            return 'string[]';
        case 'json':
            return 'Record<string, unknown>';
        case 'enum':
            return key === m.d.model?.backend_setting ? 'Backend' : (s.choices ?? []).map(str).join(' | ');
    }
}
export function settingsFile(m, header) {
    const code = new Lines();
    const model = m.d.model;
    if (model) {
        code.push(`export const BACKENDS = [${model.backends.map(str).join(', ')}] as const`, 'export type Backend = (typeof BACKENDS)[number]', '');
    }
    code.block('export interface Config {', () => {
        for (const [key, s] of Object.entries(m.d.settings)) {
            code.push(`${prop(key)}${s.default === undefined ? '?' : ''}: ${settingType(m, key, s)}`);
        }
    });
    code.blank();
    code.block('export const settings = defineSettings<Config>({', () => {
        for (const [key, s] of Object.entries(m.d.settings)) {
            const parts = [`type: ${str(s.type)}`];
            if (s.choices)
                parts.push(`choices: ${key === model?.backend_setting ? 'BACKENDS' : `[${s.choices.map(str).join(', ')}]`}`);
            if (s.default !== undefined)
                parts.push(`default: ${Array.isArray(s.default) ? `[${s.default.map(str).join(', ')}]` : typeof s.default === 'string' ? str(s.default) : String(s.default)}`);
            if (s.integer)
                parts.push('integer: true');
            if (s.secret)
                parts.push('secret: true');
            if (s.env)
                parts.push(`env: ${str(s.env)}`);
            if (s.help)
                parts.push(`help: ${str(s.help)}`);
            code.push(`${prop(key)}: { ${parts.join(', ')} },`);
        }
    }, '})');
    return finish(header, code.toString(), [rt('defineSettings')]);
}
// -- ports ---------------------------------------------------------------------------------------------------------------------
/** The Node side of the ports: where the files, the data folder and the settings file are. Only the command line and the tests use it. */
export function nodePortsFile(m, header) {
    const code = new Lines();
    code.block('export function nodePlatform(home?: string): Platform {', () => {
        code.push('const { dataDir, configFile } = appPaths(IDENTITY, home)');
        code.push(`return { fs: nodeFsBackend(), dataDir, settings: fileSettingsStore(${'`${dataDir}/settings.json`'}), configFile${m.usesBytes ? ', fingerprint: nodeFileFingerprint' : ''} }`);
    });
    return finish(header, code.toString(), [
        { module: NODE, name: 'appPaths' },
        { module: NODE, name: 'fileSettingsStore' },
        { module: NODE, name: 'nodeFileFingerprint' },
        { module: NODE, name: 'nodeFsBackend' },
        { module: './identity.js', name: 'IDENTITY' },
        { module: './ports.js', name: 'Platform', type: true },
    ]);
}
export function portsFile(m, header) {
    const code = new Lines();
    code.block('export interface Platform {', () => {
        code.push("/** Needs `stat` and `rename`; `realpath` is how links are seen. */", 'fs: FsBackend');
        code.push("/** Where the app keeps its own records, apart from the folders it works on. */", 'dataDir: string');
        code.push('/** Small saved values, such as the spending total. Persistent in the app, in memory in tests. */', 'settings: SettingsStore', 'configFile: string');
        if (m.hasModel)
            code.push('/** A model client of your own (tests); the configured backend is used when absent. */', 'client?: ILLMClient');
        if (m.hasFeatures)
            code.push("/** The operator's environment: a variable here pins a feature. Absent: nothing is pinned. */", 'env?: Readonly<Record<string, string | undefined>>');
        if (wiresTexts(m.d))
            code.push('/** The id of a new text. Absent: random. A test gives a fixed sequence. */', 'newId?: () => string');
        if (m.usesMailbox)
            code.push('/** Where mail comes from: the provider for each mailbox of the design. Written by the host; absent in the command line until it is. */', 'mailbox?: MailboxHost');
        if (m.usesBytes)
            code.push("/** What identifies a file's content for a move: bytes, not text. Absent in tests, which use the default. */", 'fingerprint?: (path: string) => Promise<string | undefined>');
    });
    for (const p of m.ports.values()) {
        const f = p.port;
        const limits = [
            `extensions: [${f.extensions.map(str).join(', ')}]`,
            `maxFileBytes: ${f.maxFileBytes}`,
            ...(f.maxChars !== undefined ? [`maxChars: ${f.maxChars}`] : []),
            ...(f.maxHtmlChars !== undefined ? [`maxHtmlChars: ${f.maxHtmlChars}`] : []),
            ...(f.maxFiles !== undefined ? [`maxFiles: ${f.maxFiles}`] : []),
            ...(f.maxDepth !== undefined ? [`maxDepth: ${f.maxDepth}`] : []),
            ...(f.maxEntriesPerFolder !== undefined ? [`maxEntriesPerFolder: ${f.maxEntriesPerFolder}`] : []),
            ...(f.skipFolders ? [`skipFolders: [${f.skipFolders.map(str).join(', ')}]`] : []),
            ...(f.includeHidden !== undefined ? [`includeHidden: ${f.includeHidden}`] : []),
        ];
        code.blank();
        code.push(`/** The design's folder port ${str(p.name)}: what is read, and how much. */`);
        code.block(`export const ${p.limits} = {`, () => limits.forEach((l) => code.push(`${l},`)), '}');
        if (f.exclude?.length) {
            code.blank();
            code.push(`/** Folder and file names no model may read. */`, `export const ${p.limits}_EXCLUDED = [${f.exclude.map(str).join(', ')}]`);
        }
        code.blank();
        code.push(`/** The folder the user set in ${str(f.root_setting)}, without a trailing slash. */`);
        code.block(`export function ${p.rootFn}(config: Config): string {`, () => {
            code.push(`const root = ${member('config', f.root_setting)}`, `if (!root) throw new Error(${str(`No folder is set (${f.root_setting})`)})`, "return root.replace(/\\/+$/, '') || '/'");
        });
        code.blank();
        code.block(`export function ${p.folderFn}(fs: FsBackend, config: Config): DocumentFolder {`, () => {
            code.push(`return { fs, root: ${p.rootFn}(config), ${f.exclude?.length ? `mayRead: excludingGate(${p.limits}_EXCLUDED), ` : ''}...${p.limits} }`);
        });
    }
    code.blank();
    code.push("/** The app's records, one JSON file per key under the data folder. */");
    code.block('export function dataAdapter(platform: Pick<Platform, ' + "'fs' | 'dataDir'" + '>): MemoryAdapter {', () => {
        code.push("return new FileSystemAdapter({ backend: platform.fs, baseDir: platform.dataDir, namespace: 'data' })");
    });
    const imports = [
        rt('FileSystemAdapter'),
        rt('excludingGate'),
        rt('DocumentFolder', true),
        rt('FsBackend', true),
        rt('ILLMClient', true),
        rt('MemoryAdapter', true),
        rt('SettingsStore', true),
        { module: './settings.js', name: 'Config', type: true },
        { module: './mailboxes.js', name: 'MailboxHost', type: true },
    ];
    return finish(header, code.toString(), imports);
}
// -- the model ------------------------------------------------------------------------------------------------------------------
export function modelFile(m, header) {
    const model = m.d.model;
    const id = m.d.identity.id;
    const code = new Lines();
    const asks = [...m.judgements.values()];
    // The chat and the `judges` section call the model as a client, behind the cap.
    const llmExposed = m.d.chat_app !== undefined || Object.keys(m.d.judges ?? {}).length > 0;
    code.block('export interface Model {', () => {
        code.push('meter: CapMeter');
        if (llmExposed)
            code.push('/** The model behind the spending cap: once the total reaches the cap, no call starts. */', 'llm: ILLMClient');
        for (const j of asks)
            code.push(`/** The text model for ${str(j.name)}, with the design's temperature and token limit; a call may bring a signal that cancels it. */`, `${j.ask}: TextModel`);
    });
    code.blank();
    code.push('/** The model, behind a spending cap. Every call is counted; once the total reaches the cap no call starts. */');
    code.block('export async function createModel(config: Config, store: SettingsStore, client?: ILLMClient): Promise<Model> {', () => {
        code.push('const inner =', '  client ??');
        code.push(`  createModelClient({ backend: ${member('config', model.backend_setting)}, apiKey: ${member('config', model.key_setting)}, proxyUrl: '', authToken: '' }, { claudeCli: () => undefined })`);
        code.push('const meter = await createCapMeter(');
        code.push(`  store,`, `  { backend: ${member('config', model.backend_setting)}, model: defaultModelForBackend(${member('config', model.backend_setting)}) },`);
        code.push(`  { keys: { total: ${str(`${id}:spent-usd`)}, byType: ${str(`${id}:spent-by-type`)} } },`, ')');
        code.push(`const capped = createCappedClient(inner, meter, { getCapUsd: () => ${member('config', model.cap_setting)} })`);
        code.block('return {', () => {
            code.push('meter,');
            if (llmExposed)
                code.push('llm: capped,');
            for (const j of asks) {
                const options = [
                    ...(j.def.temperature !== undefined ? [`temperature: ${j.constant}.temperature`] : []),
                    ...(j.def.max_tokens !== undefined ? [`maxTokens: ${j.constant}.maxTokens`] : []),
                ];
                code.push(`${j.ask}: textModelOf(withCallType(capped, ${str(j.callType)})${options.length ? `, { ${options.join(', ')} }` : ''}),`);
            }
        });
    });
    const imports = [
        rt('createCapMeter'),
        rt('createCappedClient'),
        rt('createModelClient'),
        rt('defaultModelForBackend'),
        rt('textModelOf'),
        rt('withCallType'),
        rt('CapMeter', true),
        rt('ILLMClient', true),
        rt('SettingsStore', true),
        rt('TextModel', true),
        { module: './settings.js', name: 'Config', type: true },
        ...asks.map((j) => ({ module: `./judgements/${j.file}.js`, name: j.constant })),
    ];
    return finish(header, code.toString(), imports);
}
const tsOf = (p) => (p.enum ? p.enum.map(str).join(' | ') : p.type === 'integer' ? 'number' : p.type);
const zodOf = (p) => {
    if (p.type === 'object') {
        const required = new Set(p.required ?? []);
        return `z.object({ ${Object.entries(p.properties).map(([k, q]) => `${prop(k)}: ${zodOf(q)}${required.has(k) ? '' : '.optional()'}`).join(', ')} })`;
    }
    if (p.type === 'array') {
        const required = new Set(p.items.required ?? []);
        const fields = Object.entries(p.items.properties).map(([k, q]) => `${prop(k)}: ${zodOf(q)}${required.has(k) ? '' : '.optional()'}`);
        return `z.array(z.object({ ${fields.join(', ')} }))${p.maxItems !== undefined ? `.max(${p.maxItems})` : ''}`;
    }
    if (p.enum)
        return `z.enum([${p.enum.map(str).join(', ')}])`;
    if (p.type === 'integer')
        return 'z.number().int()';
    return `z.${p.type}()${p.type === 'string' && p.maxLength !== undefined ? `.max(${p.maxLength})` : ''}`;
};
/** The type of a list element as the record keeps it. */
const itemTs = (p) => {
    const required = new Set(p.items.required ?? []);
    return `{ ${Object.entries(p.items.properties).map(([k, q]) => `${prop(k)}${required.has(k) ? '' : '?'}: ${tsOf(q)}`).join('; ')} }[]`;
};
/** The type of a nested object as the record keeps it. */
const nestedTs = (p) => {
    const required = new Set(p.required ?? []);
    return `{ ${Object.entries(p.properties).map(([k, q]) => `${prop(k)}${required.has(k) ? '' : '?'}: ${tsOf(q)}`).join('; ')} }`;
};
/** What is kept of one scalar: a free string is cut at 500 unless the design limited its length already. */
const keepOf = (value, p) => (p.type === 'string' && !p.enum && p.maxLength === undefined ? `${value}.slice(0, 500)` : value);
const cuttable = (p) => p.type === 'string' && !p.enum && p.maxLength === undefined;
/** The nested object as the record keeps it: its free strings cut. */
const keepNested = (value, p) => {
    const required = new Set(p.required ?? []);
    const fields = [];
    for (const [k, q] of Object.entries(p.properties)) {
        const v = member('x', k);
        if (required.has(k))
            fields.push(`${prop(k)}: ${keepOf(v, q)}`);
        else if (cuttable(q))
            fields.push(`...(${v} ? { ${prop(k)}: ${v}.slice(0, 500) } : {})`);
        else
            fields.push(`...(${v} !== undefined ? { ${prop(k)}: ${v} } : {})`);
    }
    return `((x) => ({ ${fields.join(', ')} }))(${value})`;
};
/** The list as the record keeps it: each element with its free strings cut. */
const keepList = (value, p) => {
    const required = new Set(p.items.required ?? []);
    const fields = [];
    for (const [k, q] of Object.entries(p.items.properties)) {
        const v = member('x', k);
        if (required.has(k))
            fields.push(`${prop(k)}: ${keepOf(v, q)}`);
        else if (cuttable(q))
            fields.push(`...(${v} ? { ${prop(k)}: ${v}.slice(0, 500) } : {})`);
        else
            fields.push(`...(${v} !== undefined ? { ${prop(k)}: ${v} } : {})`);
    }
    return `${value}.map((x) => ({ ${fields.join(', ')} }))`;
};
export function judgementFile(j, header) {
    const def = j.def;
    const props = Object.entries(def.entry.properties);
    const required = new Set(def.entry.required ?? []);
    const code = new Lines();
    code.push(`/** The instructions of the judgement, as in the design (judgements.${j.name}.system). */`);
    code.push(`export const PROMPT =\n  ${longString(def.system, '  ')}`);
    code.blank();
    const consts = [
        `listKey: ${str(def.list_key)}`,
        ...(def.batch_size !== undefined ? [`batchSize: ${def.batch_size}`] : []),
        ...(def.concurrency !== undefined ? [`concurrency: ${def.concurrency}`] : []),
        ...(def.max_tokens !== undefined ? [`maxTokens: ${def.max_tokens}`] : []),
        ...(def.temperature !== undefined ? [`temperature: ${def.temperature}`] : []),
    ];
    code.push('/** What the design says about the judgement besides its prompt. */');
    code.push(`export const ${j.constant} = { ${consts.join(', ')} } as const`);
    code.blank();
    code.push('/** One answer entry. A bad entry loses only itself. */');
    code.block(`export const ${j.entryType} = z.object({`, () => {
        for (const [key, p] of props)
            code.push(`${prop(key)}: ${zodOf(p)}${required.has(key) ? '' : '.optional()'},`);
    }, '})');
    code.push(`export type ${j.entryType} = z.infer<typeof ${j.entryType}>`);
    code.blank();
    code.push('/** What is kept for a document. The model\'s words are cut, so a long answer cannot fill the store. */');
    code.block(`export interface ${j.recordType} {`, () => {
        for (const [key, p] of props)
            code.push(`${prop(key)}${required.has(key) ? '' : '?'}: ${p.type === 'array' ? itemTs(p) : p.type === 'object' ? nestedTs(p) : tsOf(p)}`);
        for (const line of recordFieldTypes(def))
            code.push(line);
    });
    code.blank();
    const mail = readsMail(j);
    code.block(mail ? mailJudgementSignature(j) : `export function ${j.fn}(folder: DocumentFolder${clockParam(def)}): JudgeSpec<DocumentRef, ${j.entryType}, ${j.recordType}> {`, () => {
        code.block('return {', () => {
            if (mail)
                code.push(...MAIL_JUDGEMENT_PARTS.slice(0, 2));
            else
                code.push('// id, basis (a hash of the text, so an edited file is judged again), render (the permission gate, then the wrapped text) and', '// readId (the model is shown the name escaped; its answer is read back to the real name)');
            code.push(mail ? mailJudgePartsLine(def) : '...documentJudgeParts(folder),', def.own_untrusted_notice ? 'system: PROMPT,' : 'system: `${PROMPT}\\n\\n${UNTRUSTED_CONTENT_PROMPT}`,', `listKey: ${j.constant}.listKey,`, `entry: ${j.entryType},`, `entryId: (entry) => ${member('entry', def.id_field)},`);
            code.block('toRecord: (entry, item) => ({', () => {
                for (const [key, p] of props) {
                    const value = member('entry', key);
                    if (key === def.id_field)
                        code.push(`${prop(key)}: item.id,`);
                    else if (def.normalise?.[key])
                        code.push(normalisedLine(key, value));
                    else if (p.type === 'object')
                        code.push(required.has(key) ? `${prop(key)}: ${keepNested(value, p)},` : `...(${value} !== undefined ? { ${prop(key)}: ${keepNested(value, p)} } : {}),`);
                    else if (p.type === 'array')
                        code.push(required.has(key) ? `${prop(key)}: ${keepList(value, p)},` : `...(${value} !== undefined ? { ${prop(key)}: ${keepList(value, p)} } : {}),`);
                    else if (required.has(key))
                        code.push(`${prop(key)}: ${keepOf(value, p)},`);
                    else if (cuttable(p))
                        code.push(`...(${value} ? { ${prop(key)}: ${value}.slice(0, 500) } : {}),`);
                    else
                        code.push(`...(${value} !== undefined ? { ${prop(key)}: ${value} } : {}),`);
                }
                for (const line of recordFieldLines(def))
                    code.push(line);
            }, '}),');
        });
    });
    return finish(header, code.toString(), [rt('UNTRUSTED_CONTENT_PROMPT'), rt('documentJudgeParts'), rt('DocumentFolder', true), rt('DocumentRef', true), rt('JudgeSpec', true), ...mailJudgementImports, { module: 'zod', name: 'z' }]);
}
// -- decisions -----------------------------------------------------------------------------------------------------------------
export function moveFile(move, header) {
    const d = move.def;
    const code = new Lines();
    code.push(`/** The design's numbers for the decision ${str(move.name)}. */`);
    code.push(`export const ${move.constant} = { maxMoves: ${d.maxMoves}, retain: ${d.retain ?? 20}, destination: ${str(move.destinationDir)} } as const`);
    code.blank();
    code.push('/** Moves files inside the folder, never replacing one, and keeps what it needs to put them back. */');
    const fp = d.fingerprint === 'bytes';
    code.block(`export function ${move.create}(fs: FsBackend, root: string, adapter: MemoryAdapter${fp ? ', fingerprint?: (path: string) => Promise<string | undefined>' : ''}): FileMover {`, () => {
        code.block('return createFileMover({', () => {
            code.push('fs,', 'root,', `store: adapterLogStore(adapter, { prefix: ${str(`${move.file}:`)}, retain: ${move.constant}.retain }),`, `maxMoves: ${move.constant}.maxMoves,`);
            if (d.protectedFolders)
                code.push(`protectedFolders: [${d.protectedFolders.map(str).join(', ')}],`);
            if (fp)
                code.push('...(fingerprint ? { fingerprint } : {}),');
        }, '})');
    });
    const imports = [rt('adapterLogStore'), rt('createFileMover'), rt('FileMover', true), rt('FsBackend', true), rt('MemoryAdapter', true)];
    return finish(header, code.toString(), imports);
}
export function approvalsFile(m, header) {
    const moves = [...m.moves.values()];
    const code = new Lines();
    code.push('/** Only `approve` of these applies a move or an undo, and only the screen or command line holds it. */');
    code.block(`export function createAppApprovals(fs: FsBackend, pendingDir: string, ${moves.length ? 'movers' : '_movers'}: { ${moves.map((mv) => `${mv.mover}: FileMover`).join('; ')} }${mailApprovalsParam(m)}): Approvals {`, () => {
        code.block('return createApprovals({', () => {
            code.push('store: fileStore(fs, pendingDir),');
            code.block('kinds: {', () => {
                for (const mv of moves) {
                    code.push(`${prop(mv.name)}: movers.${mv.mover}.moveKind,`);
                    if (mv.undoName)
                        code.push(`${prop(mv.undoName)}: movers.${mv.mover}.undoKind,`);
                }
                code.push(...mailApprovalsKinds(m));
            }, '},');
        }, '})');
    });
    return finish(header, code.toString(), [rt('createApprovals'), rt('fileStore'), rt('Approvals', true), rt('FileMover', true), rt('FsBackend', true), mailApprovalsImport]);
}
// -- the app --------------------------------------------------------------------------------------------------------------------
export function appFile(m, actions, header) {
    const d = m.d;
    const code = new Lines();
    const records = [...new Set([...m.judgements.values()].map((j) => j.def.records))];
    const recordType = (record) => [...m.judgements.values()].find((j) => j.def.records === record).recordType;
    const movers = [...m.moves.values()];
    code.block('export interface App {', () => {
        code.push('session: AppSession');
        if (m.hasDecisions)
            code.push('approvals: Approvals');
        for (const mv of movers)
            code.push(`${mv.mover}: FileMover`);
        for (const r of records)
            code.push(`${camel(r)}Store: RecordStore<${recordType(r)}>`);
        if (m.hasModel)
            code.push('/** The model and its spending total; made on first use. */', 'model(): Promise<Model>');
        if (d.chat_app)
            code.push("/** The chat: `ask`, answers to held calls, the facts waiting for a yes. */", 'chat: Chat');
        if (m.hasFeatures)
            code.push("/** The design's features: values, choices and the rows of a settings screen. */", 'features: Features');
        if (wiresTexts(d))
            code.push("/** The texts of the design (`texts`): create, read, change, comment, save, restore. */", 'texts: Texts');
        if (d.claims)
            code.push("/** The claims of the design (`claims`): add one, check them against their passages. */", 'claims: Claims');
        if (d.ask_and_apply?.system !== undefined)
            code.push('/** The model proposes an edit for an instruction; it is held as a suggestion until a yes. */', 'edits: ReturnType<typeof createEditSuggester>');
        if (changeLogExposed(m))
            code.push('/** What was changed in the mailbox, and what was put back: newest first. */', 'changeLog: MailDecisions[\'changes\']');
    });
    code.blank();
    const pick = ["'fs'", "'dataDir'", "'settings'", ...(m.hasModel ? ["'client'"] : []), ...(m.usesBytes ? ["'fingerprint'"] : []), ...(m.hasFeatures ? ["'env'"] : []), ...(wiresTexts(d) ? ["'newId'"] : []), ...(m.usesMailbox ? ["'mailbox'"] : [])];
    code.block(`export function createApp(config: Config, platform: Pick<Platform, ${pick.join(' | ')}>): App {`, () => {
        if (!(m.usesMailbox && m.ports.size === 0 && !m.hasDecisions))
            code.push('const { fs } = platform');
        if (m.hasFeatures)
            code.push('const features = createAppFeatures(platform.settings, platform.env)');
        if (records.length || movers.length || wiresTexts(d))
            code.push('const adapter = dataAdapter(platform)');
        if (wiresTexts(d))
            code.push(`const texts = createTexts({ memory: adapter${m.hasFeatures ? ', ...(platform.env ? { env: platform.env } : {})' : ''}, ...(platform.newId ? { newId: platform.newId } : {}) })`);
        for (const r of records)
            code.push(`const ${camel(r)}Store = adapterRecordStore<${recordType(r)}>(adapter, ${str(`${r}:`)}${pinnedOption(m, r)})`);
        for (const mv of movers)
            code.push(`const ${mv.mover} = ${mv.create}(fs, ${m.ports.get(mv.def.port).rootFn}(config), adapter${mv.def.fingerprint === 'bytes' ? ', platform.fingerprint' : ''})`);
        if (m.mails.size)
            code.push(mailDecisionsLine(m));
        if (m.hasDecisions)
            code.push(`const approvals = createAppApprovals(fs, ${'`${platform.dataDir}/pending`'}, { ${movers.map((mv) => mv.mover).join(', ')} }${m.mails.size ? ', mail' : ''})`);
        if (m.hasModel) {
            const key = d.model.key_setting;
            code.blank();
            code.push('let model: Promise<Model> | undefined');
            code.block('const getModel = (client?: ILLMClient): Promise<Model> => {', () => {
                code.block('if (!model) {', () => {
                    code.push(`if (!client && !${member('config', key)}) throw new AppActionError(${'`No API key is set. Run: ${IDENTITY.id} config set '}${key} <key>${'`'})`);
                    code.push('model = createModel(config, platform.settings, client)');
                });
                code.push('return model');
            }, '}');
            const depKeys = new Set(actions.flatMap((a) => a.deps.map((dep) => dep.key)));
            if (depKeys.has('ready')) {
                code.push('/** Makes the model, and fails before anything is read if it cannot be made (no key). Actions that ask no model never need one. */');
                code.push('const ready = async (): Promise<void> => void (await getModel(platform.client))');
            }
            for (const j of m.judgements.values()) {
                if (depKeys.has(j.ask))
                    code.push(`const ${j.ask}: TextModel = async (system, user, options) => (await getModel(platform.client)).${j.ask}(system, user, options)`);
            }
            code.blank();
        }
        if (d.claims)
            code.push('const claims = createClaims({ texts, memory: adapter, judges: async () => createJudges({ llm: (await getModel(platform.client)).llm }) })');
        if (d.ask_and_apply?.system !== undefined)
            code.push('const edits = createEditSuggester({ texts, model: () => getModel(platform.client) })');
        if (d.chat_app) {
            code.push(`const chat = createChat(buildOptions(config, chatPlatform(platform, { model: () => getModel(platform.client), hooks: createChatHooks({ config, fs, settings: platform.settings${wiresTexts(d) ? ', texts' : ''}${d.turn[d.chat_app.turn].stages.some((s) => s.use.startsWith('app:')) || Object.keys(d.judges ?? {}).length > 0 ? ', model: () => getModel(platform.client)' : ''} })${m.hasFeatures ? ', features' : ''} })))`);
        }
        code.blank();
        code.block('const session = createAppSession({', () => {
            code.push('name: IDENTITY.id,');
            if (m.hasDecisions)
                code.push('approvals,');
            code.push('jobs: createJobRunner(),');
            code.block('actions: {', () => {
                for (const a of actions) {
                    const args = a.deps.map((dep) => {
                        return [...m.ports.values()].some((p) => p.folderFn === dep.key) ? `${dep.key}: ${dep.key}(fs, config)` : dep.wire ? `${dep.key}: ${dep.wire}` : dep.key;
                    });
                    const action = `${a.fn}(${args.length ? `{ ${args.join(', ')} }` : ''})`;
                    const needs = neededFeatures(m, a.name);
                    code.push(`${prop(a.name)}: ${needs.length ? `needing(${str(a.name)}, features, [${needs.map(str).join(', ')}], ${action})` : action},`);
                }
            }, '},');
        }, '})');
        const returned = [
            'session',
            ...(m.hasDecisions ? ['approvals'] : []),
            ...movers.map((mv) => mv.mover),
            ...records.map((r) => `${camel(r)}Store`),
            ...(m.hasModel ? ['model: () => getModel(platform.client)'] : []),
            ...(d.chat_app ? ['chat'] : []),
            ...(m.hasFeatures ? ['features'] : []),
            ...(wiresTexts(d) ? ['texts'] : []),
            ...(d.claims ? ['claims'] : []),
            ...(d.ask_and_apply?.system !== undefined ? ['edits'] : []),
            ...(changeLogExposed(m) ? ['changeLog: () => mail.changes()'] : []),
        ];
        code.push(`return { ${returned.join(', ')} }`);
    });
    const imports = [
        rt('adapterRecordStore'),
        rt('AppActionError'),
        rt('createAppSession'),
        rt('createJobRunner'),
        rt('Approvals', true),
        rt('AppSession', true),
        rt('FileMover', true),
        rt('Features', true),
        rt('ILLMClient', true),
        rt('RecordStore', true),
        rt('TextModel', true),
        { module: './identity.js', name: 'IDENTITY' },
        { module: './chat.js', name: 'createChat' },
        { module: './chat-assembly.js', name: 'buildOptions' },
        { module: './chat-assembly.js', name: 'chatPlatform' },
        { module: './chat.js', name: 'Chat', type: true },
        { module: './chat-hooks.js', name: 'createChatHooks' },
        { module: './model.js', name: 'createModel' },
        { module: './model.js', name: 'Model', type: true },
        { module: './ports.js', name: 'dataAdapter' },
        { module: './ports.js', name: 'Platform', type: true },
        { module: './settings.js', name: 'Config', type: true },
        { module: './decisions/approvals.js', name: 'createAppApprovals' },
        MAIL_DECISIONS_IMPORT,
        mailApprovalsImport,
        { module: './texts.js', name: 'createTexts' },
        { module: './texts.js', name: 'Texts', type: true },
        { module: './claims.js', name: 'createClaims' },
        { module: './claims.js', name: 'Claims', type: true },
        { module: './judges.js', name: 'createJudges' },
        { module: './ask-and-apply.js', name: 'createEditSuggester' },
        { module: './features.js', name: 'createAppFeatures' },
        { module: './features.js', name: 'needing' },
        { module: './mailboxes.js', name: 'connectMailbox' },
        ...[...m.ports.values()].map((p) => ({ module: './ports.js', name: p.folderFn })),
        ...[...m.ports.values()].map((p) => ({ module: './ports.js', name: p.rootFn })),
        ...movers.map((mv) => ({ module: `./decisions/${mv.file}.js`, name: mv.create })),
        ...[...m.judgements.values()].map((j) => ({ module: `./judgements/${j.file}.js`, name: j.recordType, type: true })),
        ...actions.map((a) => ({ module: `./actions/${a.name}.js`, name: a.fn })),
    ];
    // A design with nothing that reads or writes files (a turn of judges alone) would leave `fs` unused, which the project's compiler refuses.
    let text = code.toString();
    const fsLine = '  const { fs } = platform\n';
    if (text.includes(fsLine) && !/\bfs\b/.test(text.replace(fsLine, '').replace("'fs'", '')))
        text = text.replace(fsLine, '');
    return finish(header, text, imports);
}
export const pascalName = pascal;

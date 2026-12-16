import { Lines, camel, importsUsed, member, oneLine, pascal, prop, str } from './text.js';
const MAIL = '@buildaharness/runtime/mail';
const MAIL_OPERATIONS = ['send', 'organise', 'junk_move', 'restore'];
export const isMailDecision = (dec) => MAIL_OPERATIONS.includes(dec.operation);
/** The mail decisions of a design, by name. */
export const mailDecisionsOf = (d) => Object.entries(d.decisions ?? {}).flatMap(([name, dec]) => (isMailDecision(dec) ? [[name, dec]] : []));
/** The action that puts a mail decision up, if the action is one. */
export function mailDecisionOf(m, action) {
    const def = action.decision ? m.mails.get(action.decision) : undefined;
    return def ? { name: action.decision, def } : undefined;
}
/** The mailbox port the mail decisions work on (the validator allows one). */
export const mailDecisionPort = (m) => {
    for (const dec of m.mails.values())
        if (dec.operation !== 'restore')
            return dec.port;
    return undefined;
};
const operationName = (m, operation) => [...m.mails.entries()].find(([, dec]) => dec.operation === operation)?.[0];
/** src/decisions/mail.ts: the decisions of the design, made from the shared parts over the host's mailbox. */
export function mailDecisionsFile(m, header) {
    const port = mailDecisionPort(m);
    const unasked = unaskedFeature(m);
    const immediate = restoreDecision(m)?.undo === 'immediate';
    const extras = [
        ...(unasked ? [`applyWithoutAsking: () => features.on(${str(unasked)})`] : []),
        ...(immediate ? ['immediateRestore: true'] : []),
    ];
    const send = [...m.mails.values()].find((dec) => dec.operation === 'send');
    const organise = [...m.mails.values()].find((dec) => dec.operation === 'organise');
    const junk = [...m.mails.values()].find((dec) => dec.operation === 'junk_move');
    const ceilings = [organise?.ceiling, junk?.ceiling].filter((c) => c !== undefined);
    const names = [['send', 'send'], ['organise', 'organise'], ['junkMove', 'junk_move'], ['restore', 'restore']].flatMap(([key, op]) => {
        const name = operationName(m, op);
        return name ? [`${key}: ${str(name)}`] : [];
    });
    const code = new Lines();
    code.push('/**', ' * What changes or sends mail, from the design\'s decisions. Each is put up for a person and applied only on their yes. Sending also needs the', ' * owner\'s switch (the setting the design names), which is off until they turn it on; the provider is the host\'s, asked for when first needed.', ' */');
    code.block(`export function createAppMailDecisions(host: MailboxHost | undefined, config: Config${unasked ? ', features: Features' : ''}): MailDecisions {`, () => {
        code.block('return createMailDecisions({', () => {
            code.push(`provider: () => { if (!host) throw new AppActionError(${str(`No mailbox is connected (${port ?? 'mailbox'}).`)}); return host.provider(${str(port ?? '')}, MAILBOXES[${str(port ?? '')}].route) },`);
            code.push(`permissions: () => ({ move: true, send: ${send ? `${member('config', send.send_setting)} === true` : 'false'}, delete: false }),`);
        }, `}, { names: { ${names.join(', ')} }${send?.delay_seconds ? `, delaySeconds: ${send.delay_seconds}` : ''}${ceilings.length ? `, ceiling: ${Math.min(...ceilings)}` : ''}${extras.length ? `, ${extras.join(', ')}` : ''} })`);
    });
    const candidates = [
        { module: MAIL, name: 'createMailDecisions' },
        { module: MAIL, name: 'MailDecisions', type: true },
        { module: '@buildaharness/runtime', name: 'AppActionError' },
        { module: '../mailboxes.js', name: 'MAILBOXES' },
        { module: '../mailboxes.js', name: 'MailboxHost', type: true },
        { module: '../settings.js', name: 'Config', type: true },
        { module: '@buildaharness/runtime', name: 'Features', type: true },
    ];
    return `${header}\n\n${importsUsed(code.toString(), candidates).render()}\n\n${code.toString()}\n`;
}
/** The kinds the approvals take besides the moves: the mail decisions, under the design's names. */
export const mailApprovalsParam = (m) => (m.mails.size ? ', mail: MailDecisions' : '');
export const mailApprovalsKinds = (m) => (m.mails.size ? ['...mail.kinds,'] : []);
export const mailApprovalsImport = { module: MAIL, name: 'MailDecisions', type: true };
export const MAIL_DECISIONS_IMPORT = { module: './decisions/mail.js', name: 'createAppMailDecisions' };
/** The feature that lets a single organise change apply without asking, if the design says so. */
const unaskedFeature = (m) => {
    for (const dec of m.mails.values())
        if (dec.operation === 'organise' && dec.apply_without_asking)
            return dec.apply_without_asking.feature;
    return undefined;
};
const restoreDecision = (m) => {
    for (const dec of m.mails.values())
        if (dec.operation === 'restore')
            return dec;
    return undefined;
};
/** The app gives its change log to the host (restore `change_log: exposed`). */
export const changeLogExposed = (m) => restoreDecision(m)?.change_log === 'exposed';
export const mailDecisionsLine = (m) => `const mail = createAppMailDecisions(platform.mailbox, config${unaskedFeature(m) ? ', features' : ''})`;
/** The action of a mail decision: takes what the decision shows, puts it up and says whether it did. */
export function compileMailDecisionAction(m, name, action, header) {
    const decisionName = action.decision;
    const dec = m.mails.get(decisionName);
    const Pascal = pascal(name);
    const input = action.flow.nodes.find((n) => n.type === 'input');
    const props = (input.output_schema?.properties ?? {});
    const required = new Set(input.output_schema?.required ?? []);
    const zodOf = (key) => {
        const p = props[key];
        const base = p.enum ? `z.enum([${p.enum.map(str).join(', ')}])` : 'z.string()';
        return required.has(key) ? base : `${base}.optional()`;
    };
    const code = new Lines();
    const fields = Object.keys(props).map((k) => `${prop(k)}: ${zodOf(k)}`);
    code.push(`const Input = ${fields.length ? `z.object({ ${fields.join(', ')} }).strict()` : 'z.object({}).strict()'}`, '');
    code.block(`export interface ${Pascal}Deps {`, () => code.push('/** The mail decisions of the app. */', 'mail: MailDecisions'));
    code.blank();
    code.push(`/** What the action gives back: whether decision ${str(decisionName)} is waiting for a person. Nothing has changed or gone yet. */`);
    const immediate = dec.operation === 'restore' && dec.undo === 'immediate';
    code.block(`export interface ${Pascal}Result {`, () => code.push('staged: boolean', ...(immediate ? ['/** Put back at once: nothing waits for a yes. */', 'applied?: boolean'] : []), 'count?: number', 'reason?: string'));
    code.blank();
    if (action.description)
        code.push(`/** ${oneLine(action.description)} */`);
    const get = (k) => member('input', k);
    const call = {
        send: `deps.mail.send(ctx, { to: ${get('to')}, subject: ${get('subject')}, body: ${get('body')}${props.cc ? `, cc: ${get('cc')}` : ''}${props.bcc ? `, bcc: ${get('bcc')}` : ''}${props.thread_id ? `, threadId: ${get('thread_id')}` : ''} })`,
        organise: `deps.mail.organise(ctx, { messageIds: ${get('message_ids')}, change: ${get('change')}${props.folder ? `, folder: ${get('folder')}` : ''} })`,
        junk_move: `deps.mail.junkMove(ctx, { messageIds: ${get('message_ids')} })`,
        restore: `deps.mail.restore(ctx, { ${props.action_id ? `...(${get('action_id')} !== undefined ? { actionId: ${get('action_id')} } : {})` : ''} })`,
    };
    code.block(`export function ${camel(name)}(deps: ${Pascal}Deps): ActionSpec<z.infer<typeof Input>, ${Pascal}Result> {`, () => {
        code.block('return {', () => {
            code.push('input: Input,', `stop: ${str(action.stop)},`, 'takesMessages: false,');
            code.block('async run(input, ctx) {', () => {
                code.push(`// decision ${str(decisionName)} (${dec.operation}): put it up for a person. Nothing leaves or changes before they approve.`);
                code.push(`const r = await ${call[dec.operation]}`);
                if (immediate)
                    code.push("if ('applied' in r) return { staged: false, applied: true, count: r.count }");
                code.push('return r.staged ? { staged: true, count: r.count } : { staged: false, reason: r.reason }');
            }, '},');
        });
    });
    const candidates = [
        { module: 'zod', name: 'z' },
        { module: '@buildaharness/runtime', name: 'ActionSpec', type: true },
        { module: MAIL, name: 'MailDecisions', type: true },
    ];
    const returns = [
        { key: 'staged', ts: 'boolean', role: 'customOutput', optional: false },
        ...(immediate ? [{ key: 'applied', ts: 'boolean', role: 'customOutput', optional: true }] : []),
        { key: 'count', ts: 'number', role: 'customOutput', optional: true },
        { key: 'reason', ts: 'string', role: 'customOutput', optional: true },
    ];
    return {
        name,
        ...(action.description ? { description: action.description } : {}),
        stop: action.stop,
        inputs: Object.fromEntries(Object.entries(props).map(([k, p]) => [k, { type: p.type ?? 'string', ...(p.enum ? { enum: p.enum } : {}), ...(p.description ? { description: p.description } : {}) }])),
        file: `actions/${name}.ts`,
        fn: camel(name),
        Pascal,
        deps: [{ key: 'mail', type: 'MailDecisions', wire: 'mail' }],
        returns,
        decision: { operation: dec.operation, name: decisionName },
        text: `${header}\n\n${importsUsed(code.toString(), candidates).render()}\n\n${code.toString()}\n`,
    };
}

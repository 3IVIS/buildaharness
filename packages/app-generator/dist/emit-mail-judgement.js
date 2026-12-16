import { camel, member, prop, str } from './text.js';
const MAIL = '@buildaharness/runtime/mail';
const RUNTIME = '@buildaharness/runtime';
/** True when the judgement reads mail. */
export const readsMail = (j) => j.mailbox !== undefined;
/** The function that makes the judgement's spec: it is given the threads of the mailbox, not a folder. */
export const mailJudgementSignature = (j) => `export function ${j.fn}(items: MailThreadItems${clockParam(j.def)}): JudgeSpec<Thread, ${j.entryType}, ${j.recordType}> {`;
export const MAIL_JUDGEMENT_PARTS = [
    '// id (the thread), basis (a thread is judged again when mail is added to it), render (the privacy gate again, then the wrapped text) and',
    '// readId',
    '...mailJudgeParts(items),',
];
/**
 * The parts line of a mail judgement: with `thread_view`, what a model is shown of a thread is set (header, messages, body characters). A
 * judgement that keeps a date from its answer (`normalise`) weighs deadlines, so its requests say today's date.
 */
export function mailJudgePartsLine(def) {
    const v = def.thread_view ?? {};
    const options = [Object.keys(def.normalise ?? {}).length ? 'today: true' : '', v.header !== undefined ? `header: ${str(v.header)}` : '', v.messages !== undefined ? `maxMessages: ${v.messages}` : '', v.body_chars !== undefined ? `maxBodyChars: ${v.body_chars}` : ''].filter(Boolean);
    return options.length ? `...mailJudgeParts(items, { ${options.join(', ')} }),` : MAIL_JUDGEMENT_PARTS[2];
}
/** True when the judgement over a mailbox is the junk one (signals, sender profiles, guards): `junk` is declared. */
export const isJunkJudgement = (j) => j.mailbox !== undefined && j.def.junk !== undefined;
/**
 * The lines that judge a mailbox for spam (parts.mail_junk): the junk call of the runtime, not `judgeBatchFrom`. The signals are learned from the
 * mailbox, a sender with a kind is decided from its profile, and the reply guard reads the review records the design names; the guards only ever
 * lower a spam call. `thread_view` sets the messages and characters shown. The result is read like a judgement's.
 */
export function junkCallLines(c) {
    const d = c.j.def.junk;
    const owner = (records) => [...c.judgements.values()].find((x) => x.def.records === records);
    const lines = [`await classifyMailJunk(${c.mailbox}, {`, `  ask: ${c.ask},`, `  store: ${c.store},`, `  system: ${c.j.fn}(${c.mailbox}).system,`];
    if (d.signals === 'none')
        lines.push("  signals: 'none',");
    if (d.learn)
        lines.push(`  learn: { ${Object.entries({ minSender: d.learn.min_sender, minDomain: d.learn.min_domain, minPurity: d.learn.min_purity }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join(', ')} },`);
    if (d.profiles)
        lines.push(`  profiles: ${c.storeOf(owner(d.profiles.records))} as never,`);
    if (d.reply_guard)
        lines.push(`  replyGuard: ${c.storeOf(owner(d.reply_guard.records))},`);
    if (c.j.def.batch_size !== undefined)
        lines.push(`  batchSize: ${c.j.constant}.batchSize,`);
    if (c.j.def.concurrency !== undefined)
        lines.push(`  concurrency: ${c.j.constant}.concurrency,`);
    if (c.j.def.thread_view?.messages !== undefined)
        lines.push(`  messagesPerThread: ${c.j.def.thread_view.messages},`);
    if (c.j.def.thread_view?.body_chars !== undefined)
        lines.push(`  maxBodyChars: ${c.j.def.thread_view.body_chars},`);
    if (c.again)
        lines.push(`  ...(${c.again} ? { again: true } : {}),`);
    lines.push('  shouldStop: ctx.shouldStop,', '  signal: ctx.signal,', '})');
    return lines;
}
/** What a judgement file over a mailbox imports besides the usual. */
export const mailJudgementImports = [
    { module: MAIL, name: 'mailJudgeParts' },
    { module: MAIL, name: 'MailThreadItems', type: true },
    { module: MAIL, name: 'Thread', type: true },
];
/** What an action that judges a mailbox imports. */
export const mailActionImports = [
    { module: RUNTIME, name: 'judgeBatchFrom' },
    { module: MAIL, name: 'MailThreadItems', type: true },
    { module: MAIL, name: 'classifyMailJunk' },
];
/** The dependency an action has on the mailbox of a judgement: a function, so a mailbox that is not connected fails when asked, not when the app starts. */
export function mailboxDep(name, readSetting) {
    return {
        key: `${camel(name)}Mailbox`,
        type: '() => MailThreadItems',
        wire: `() => connectMailbox(platform.mailbox, ${str(name)}, ${member('config', readSetting)} === true)`,
    };
}
/** A judgement with a clock field takes the time as a parameter (default: the real time), so a test can fix it. */
export const clockParam = (def) => (Object.values(def.record_fields ?? {}).some((f) => 'clock' in f) ? ', now: () => string = () => new Date().toISOString()' : '');
/** The lines of the record's type for the record fields. */
export const recordFieldTypes = (def) => Object.entries(def.record_fields ?? {}).map(([key, f]) => `${prop(key)}: ${'clock' in f ? 'string' : typeof f.value}`);
/** The lines of the record the answer makes for the record fields. */
export const recordFieldLines = (def) => Object.entries(def.record_fields ?? {}).map(([key, f]) => `${prop(key)}: ${'clock' in f ? 'now()' : JSON.stringify(f.value)},`);
/** An answer field kept as a full ISO time; one that is not a date is left out. */
export const normalisedLine = (key, value) => `...(${value} !== undefined && !Number.isNaN(Date.parse(${value})) ? { ${prop(key)}: new Date(Date.parse(${value})).toISOString() } : {}),`;
/** The option that makes a stored record with the pin's value a person's decision, for the store of one record kind. */
export function pinnedOption(m, record) {
    const pin = [...m.judgements.values()].find((j) => j.def.records === record)?.def.pin;
    return pin ? `, { pinned: (r) => ${member('r', pin.field)} === ${JSON.stringify(pin.equals)} }` : '';
}

import { Indexed } from './index-sync.js';
import { MemoryError } from './errors.js';
import { screenText, screenValue } from './screen.js';
import { at, searchable } from './entry.js';
import { wrapNotes } from './context.js';
import { searchRecord } from './search.js';
import { Memories, shownTo } from './memories.js';
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const MAX_RESULT_CHARS = 4000;
/** Where messages added without a conversation go. */
export const NO_CONVERSATION = 'default';
export function createMemory(options) {
    const { store, redact } = options;
    const now = options.now ?? (() => new Date());
    const newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    const index = options.index ? new Indexed(options.index, store, options.onError) : undefined;
    const memories = new Memories({
        index,
        store, modelCallsPerDay: options.limits?.modelCallsPerDay, model: options.model, embedder: options.embedder, redact, policy: options.policy ?? {}, now, newId, onError: options.onError,
    });
    /** Extraction running in the background; `idle` waits for it. */
    const running = new Set();
    function background(task) {
        const done = task.catch((error) => options.onError?.(error)).finally(() => running.delete(done));
        running.add(done);
    }
    function user(scope) {
        if (typeof scope?.userId !== 'string' || scope.userId === '')
            throw new MemoryError('Invalid', 'userId is required');
        return scope.userId;
    }
    /** One spelling for every time, so that they sort as text. */
    function time(value) {
        const date = value === undefined ? now() : new Date(value);
        if (Number.isNaN(date.getTime()))
            throw new MemoryError('Invalid', `not a time: ${value}`);
        return date.toISOString();
    }
    const ownScope = (scope) => ({
        userId: user(scope),
        ...(scope.agentId !== undefined && { agentId: scope.agentId }),
        ...(scope.runId !== undefined && { runId: scope.runId }),
    });
    async function page(o, extra = {}) {
        const limit = Math.min(Math.max(1, Math.floor(o.limit ?? DEFAULT_LIMIT)), MAX_LIMIT);
        // One more than asked for, to know whether there is a next page.
        const found = await store.query({
            userId: user(o.filters),
            agentId: o.filters.agentId,
            conversationId: o.filters.runId,
            since: o.since === undefined ? undefined : time(o.since),
            until: o.until === undefined ? undefined : time(o.until),
            after: o.cursor === undefined ? undefined : readCursor(o.cursor),
            ...extra,
            limit: limit + 1,
        });
        const results = found.slice(0, limit);
        const last = results.at(-1);
        return found.length > limit && last ? { results, cursor: writeCursor({ at: at(last), conversationId: last.conversationId, seq: last.seq }) } : { results };
    }
    function actionEntry(input, scope) {
        const own = ownScope(scope);
        if (!input.tool)
            throw new MemoryError('Invalid', 'an action needs a tool');
        const result = input.result === undefined ? undefined : screenText(input.result, redact).slice(0, MAX_RESULT_CHARS);
        return {
            kind: 'action',
            id: input.id ?? newId(),
            scope: own,
            actor: input.actor ?? own.agentId ?? 'agent',
            conversationId: own.runId ?? NO_CONVERSATION,
            tool: input.tool,
            summary: screenText(input.summary, redact),
            outcome: input.outcome,
            observedBy: input.observedBy,
            startedAt: time(input.startedAt),
            ...(input.endedAt !== undefined && { endedAt: time(input.endedAt) }),
            ...(input.args !== undefined && { args: screenValue(input.args, redact) }),
            ...(result !== undefined && { result }),
            ...(input.requestedBy !== undefined && { requestedBy: input.requestedBy }),
            ...(input.approval !== undefined && { approval: input.approval }),
            ...(input.undoes !== undefined && { undoes: input.undoes }),
        };
    }
    /** Vectors are an index: failing to make them never fails the write, and `reindex` fills them in later. */
    async function embed(userId, entries) {
        const { embedder } = options;
        if (!embedder || entries.length === 0)
            return true;
        try {
            const vectors = await embedder.embed(entries.map(searchable));
            await store.putVectors(userId, embedder.model, entries.map((e, i) => ({ id: e.id, vector: vectors[i] })));
            return true;
        }
        catch (error) {
            options.onError?.(error);
            return false;
        }
    }
    function searchOptions(o) {
        user(o.filters);
        return { ...o, since: o.since === undefined ? undefined : time(o.since), until: o.until === undefined ? undefined : time(o.until) };
    }
    async function recordAction(input, scope) {
        const entry = actionEntry(input, scope);
        const [stored] = await store.append([entry]);
        if (stored)
            await embed(entry.scope.userId, [stored]);
        return (stored ?? (await store.get(entry.scope.userId, entry.id)));
    }
    function wrap(name, run, scope) {
        return async (...args) => {
            const startedAt = time(undefined);
            const record = async (outcome, result) => {
                try {
                    await recordAction({ tool: name, summary: `${name}: ${outcome}`, args: args[0], result: asText(result), outcome, observedBy: 'runtime', startedAt, endedAt: time(undefined) }, scope);
                }
                catch (error) {
                    options.onError?.(error);
                }
            };
            let value;
            try {
                value = await run(...args);
            }
            catch (error) {
                await record('failed', error instanceof Error ? error.message : error);
                throw error;
            }
            await record('succeeded', value);
            return value;
        };
    }
    return {
        /**
         * Stores what was said. Reading it into memories happens in batches in the background; `extract: 'now'` reads it
         * before returning, for when the user asks for something to be remembered. `facts` are stated by the host itself.
         */
        async add(input, o) {
            const scope = ownScope(o);
            const messages = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
            const entries = [];
            for (const m of messages) {
                if (m.private)
                    continue;
                const text = screenText(m.content, redact);
                if (!text)
                    continue;
                entries.push({
                    kind: 'message',
                    id: m.id ?? newId(),
                    scope,
                    conversationId: scope.runId ?? NO_CONVERSATION,
                    role: m.role,
                    ...(m.name !== undefined && { name: m.name }),
                    text,
                    at: time(m.timestamp ?? o.timestamp),
                });
            }
            const until = o.expirationDate === undefined ? undefined : time(o.expirationDate).slice(0, 10);
            const stored = await store.append(entries);
            await embed(scope.userId, stored);
            const conversation = { ...scope, runId: scope.runId ?? NO_CONVERSATION };
            const asIs = o.infer === false;
            // Noted before anything reads the messages, so that a later batch still applies it.
            await memories.noteOptions(scope.userId, stored, { asIs, metadata: o.metadata, until });
            if (asIs) {
                const results = [];
                for (const entry of stored) {
                    if (entry.kind !== 'message' || entry.role !== 'user')
                        continue;
                    results.push(...(await memories.stated(conversation, [{ claim: entry.text }], entry)));
                }
                return { results };
            }
            if (o.facts) {
                const said = stored.filter((e) => e.kind === 'message' && e.role === 'user').at(-1);
                if (!said)
                    throw new MemoryError('Invalid', 'facts come with the user message they were stated in');
                return { results: await memories.stated(conversation, o.facts, said) };
            }
            if (o.extract === 'now')
                return { results: await memories.process(conversation, { force: true, project: o.project }) };
            background(memories.process(conversation, { project: o.project }));
            return { results: [] };
        },
        /**
         * Something the agent itself wants remembered, as from its `memory_add` tool. It is stored as the agent's words and
         * waits for the person: it is never used while waiting and never changes another memory.
         */
        async propose(claim, o) {
            const scope = ownScope(o);
            const text = screenText(claim, redact);
            if (!text)
                throw new MemoryError('Invalid', 'nothing to remember');
            const conversationId = scope.runId ?? NO_CONVERSATION;
            const [entry] = await store.append([{ kind: 'message', id: newId(), scope, conversationId, role: 'assistant', text, at: time(undefined) }]);
            await embed(scope.userId, [entry]);
            return { results: await memories.stated({ ...scope, runId: conversationId }, [{ claim: text }], entry, 'agent') };
        },
        /** Reads what is left of a conversation into memories. */
        async endConversation(runId, o) {
            const conversation = { ...ownScope(o), runId };
            const results = await memories.process(conversation, { force: true, project: o.project });
            // What was read is stored either way: a failure here is reported, and it is tried again next time.
            await memories.settle(conversation).catch((error) => options.onError?.(error));
            // What settling withdrew is not reported as a result of this conversation.
            const now = await Promise.all(results.map((m) => memories.get(m.scope.userId, m.id)));
            return { results: now.filter((m) => !!m && m.status !== 'rejected') };
        },
        /** Waits for extraction running in the background. */
        async idle() {
            await Promise.all([...running]);
        },
        get: async (id, o) => memories.get(user(o.filters), id),
        getAll: async (o) => memories.page(user(o.filters), o),
        pending: async (o) => memories.page(user(o.filters), { ...o, status: ['waiting', 'disputed'] }),
        /** For the person, never a tool the model can call. */
        confirm: async (id, o) => memories.confirm(user(o.filters), id),
        reject: async (id, o) => memories.reject(user(o.filters), id),
        update: async (id, patch, o) => memories.update(user(o.filters), id, patch),
        delete: async (id, o) => memories.forget(user(o.filters), id, !!o.erase),
        history: async (id, o) => memories.history(user(o.filters), id),
        undo: async (seq, o) => memories.undo(user(o.filters), seq),
        /** The newest changes to any memory, for a history view; `undo` takes the `seq` of one. */
        changes: async (o) => memories.changes(user(o.filters), Math.min(Math.max(1, Math.floor(o.limit ?? 50)), 1000)),
        /** Claims to treat as forgotten although they were never memories here, for instance when moving from another store. */
        neverLearn: async (claims, o) => memories.neverLearn(user(o.filters), claims),
        /** Where a memory came from: its evidence and the messages or actions it rests on. */
        async why(id, o) {
            const userId = user(o.filters);
            const statements = await memories.statements(userId, id);
            const entries = await Promise.all([...new Set(statements.map((s) => s.ref.entryId))].map((e) => store.get(userId, e)));
            const tag = (await memories.get(userId, id))?.metadata;
            return {
                statements,
                entries: entries.filter((e) => !!e),
                // An imported memory has no words behind it: this says why.
                ...(typeof tag?.importedFrom === 'string' && { imported: { from: tag.importedFrom, at: tag.importedAt } }),
            };
        },
        /** Memories and record entries that bear on the query, best first. Nothing is a valid answer. */
        async search(query, o) {
            const narrowed = searchOptions(o);
            const found = await memories.recall(narrowed.filters, query, { project: o.project, context: o.context, limit: Math.min(Math.max(1, o.topK ?? 10), 100), threshold: o.threshold, since: narrowed.since, until: narrowed.until });
            return { memories: found.map(({ memory, ...how }) => ({ ...memory, ...how })), results: await searchRecord(options, query, narrowed) };
        },
        /**
         * The block a host puts into its prompt: memories, then what was said in other conversations than the one in
         * `filters.runId` (that one is already there). Empty when nothing bears on the query, and on any failure.
         */
        async buildContext(query, o) {
            const narrowed = searchOptions(o);
            const nothing = { text: '', memories: [], entries: [], ask: [] };
            const build = async () => {
                const current = narrowed.filters.runId;
                const found = await memories.recall(narrowed.filters, query, { project: o.project, context: o.context, limit: Math.min(Math.max(1, o.topK ?? 10), 100), threshold: o.threshold, since: narrowed.since, until: narrowed.until });
                const hits = await searchRecord(options, query, { ...narrowed, filters: { ...narrowed.filters, runId: undefined } }, current);
                // A message that a replaced memory rests on says so, and gives the value that holds now.
                const replaced = new Map();
                const shown = [];
                for (const hit of hits) {
                    const resting = await memories.restingOn(narrowed.filters.userId, hit.id);
                    // What may not be used as a memory does not come back through the message it was said in.
                    if (resting.some((m) => m.status === 'rejected' || (m.status === 'waiting' && m.sensitive)))
                        continue;
                    shown.push(hit);
                    for (const m of resting) {
                        if (m.status !== 'replaced')
                            continue;
                        const next = m.metadata?.replacedBy ? await memories.get(narrowed.filters.userId, m.metadata.replacedBy) : undefined;
                        replaced.set(hit.id, next?.status === 'active' && shownTo(next, narrowed.filters) ? next.memory : '');
                    }
                }
                const ask = (await memories.toAsk(narrowed.filters)).slice(0, 3);
                const context = wrapNotes({ memories: found, hits: shown, replaced, ask }, o.budgetChars ?? 4000);
                await memories.touch(narrowed.filters.userId, context.memories);
                return context;
            };
            // Recall never holds up or breaks the turn.
            let timer;
            const tooSlow = new Promise((resolve) => {
                timer = setTimeout(() => {
                    options.onError?.(new MemoryError('Invalid', 'recall took too long'));
                    resolve(nothing);
                }, options.limits?.contextTimeoutMs ?? 1000);
            });
            try {
                return await Promise.race([build(), tooSlow]);
            }
            catch (error) {
                options.onError?.(error);
                return nothing;
            }
            finally {
                clearTimeout(timer);
            }
        },
        /**
         * Forgets everything about a topic. By default only lists what that would be: pass `dryRun: false` to do it. With
         * `erase`, removes it for good. Messages that no memory rests on are not removed.
         */
        async forgetMatching(topic, o) {
            const userId = user(o.filters);
            const matches = await memories.about(userId, topic);
            if (o.dryRun === false)
                for (const m of matches)
                    await memories.forget(userId, m.id, !!o.erase);
            return { matches };
        },
        /**
         * Something worth asking the person, if anything: at most one per conversation by default. The host words the
         * question and passes the reply to `answer`. Silence is not a yes.
         */
        async openQuestions(o) {
            const scope = ownScope(o.filters);
            const found = await memories.question({ ...scope, runId: scope.runId ?? NO_CONVERSATION }, o.topic, o.perConversation ?? 1);
            return { results: found ? [found] : [] };
        },
        /** The person's reply to a question, in their own words. For the host, never a tool the model can call. */
        answer: async (id, reply, o) => memories.answer(user(o.filters), id, reply),
        /** Model calls made for this user today. */
        async usage(o) {
            return { modelCallsToday: await memories.modelCalls(user(o.filters)) };
        },
        /** Makes the vectors that are missing, for instance after the embedder changed. Returns how many were made. */
        async reindex(o) {
            const userId = user(o.filters);
            let embedded = 0;
            if (index) {
                let cursor;
                do {
                    const page = await memories.page(userId, { limit: o.batch ?? 100, cursor });
                    await index.sync(userId, page.results.map((m) => m.id));
                    cursor = page.cursor;
                } while (cursor);
            }
            while (options.embedder) {
                const missing = await store.withoutVector(userId, options.embedder.model, o.batch ?? 100);
                if (missing.length === 0 || !(await embed(userId, missing)))
                    break;
                embedded += missing.length;
            }
            return { embedded };
        },
        async readRecord(o) {
            return (await page(o, { kind: 'message' }));
        },
        timeline(o) {
            return page(o);
        },
        recordAction,
        async actions(o) {
            // With a query the best matches come first, in one page.
            if (o.query !== undefined) {
                const hits = await searchRecord(options, o.query, searchOptions({ ...o, topK: o.limit }), undefined, { kind: 'action', tool: o.tool, outcome: o.outcome });
                return { results: hits.map(({ score: _score, ways: _ways, ...action }) => action) };
            }
            return (await page(o, { kind: 'action', tool: o.tool, outcome: o.outcome }));
        },
        /** The same tools, each call recorded as it really ended. */
        trackTools(tools, o) {
            ownScope(o);
            return Object.fromEntries(Object.entries(tools).map(([name, tool]) => {
                if (typeof tool === 'function')
                    return [name, wrap(name, tool, o)];
                if (!tool.execute)
                    return [name, tool];
                return [name, { ...tool, execute: wrap(name, tool.execute.bind(tool), o) }];
            }));
        },
        async deleteAll(o) {
            // The index first: if it cannot be emptied, nothing is removed and the call can be made again.
            if (o.filters.agentId === undefined && o.filters.runId === undefined)
                await index?.removeAll(user(o.filters));
            await store.remove({ userId: user(o.filters), agentId: o.filters.agentId, conversationId: o.filters.runId }, { erase: o.erase });
        },
        /** The record first, then the memories with their evidence, a page at a time. */
        async export(o) {
            const userId = user(o.filters);
            let entries = [];
            // A cursor starting with "m" is past the record.
            if (!o.cursor?.startsWith('m')) {
                const record = await page(o);
                if (record.cursor !== undefined)
                    return { schemaVersion: 1, entries: record.results, cursor: record.cursor };
                entries = record.results;
            }
            const { memories: found, statements, cursor } = await memories.exportPage(userId, { limit: o.limit, cursor: o.cursor?.startsWith('m') ? o.cursor.slice(1) : undefined });
            return { schemaVersion: 1, entries, memories: found, statements, ...(cursor !== undefined && { cursor: `m${cursor}` }) };
        },
        /** Brings exported entries into one user's memory. Running it again adds nothing twice. */
        async import(data, o) {
            const userId = user(o.filters);
            if (data.schemaVersion !== 1)
                throw new MemoryError('NotSupported', `export version ${String(data.schemaVersion)}`);
            const entries = data.entries.map((e) => {
                const scope = { ...e.scope, userId };
                if (e.kind === 'message')
                    return { ...e, scope, text: screenText(e.text, redact), at: time(e.at) };
                return {
                    ...e,
                    scope,
                    summary: screenText(e.summary, redact),
                    startedAt: time(e.startedAt),
                    ...(e.args !== undefined && { args: screenValue(e.args, redact) }),
                    ...(e.result !== undefined && { result: screenText(e.result, redact) }),
                };
            });
            const added = await store.restore(entries);
            await embed(userId, entries);
            // Skipped: already there, or its number in that conversation is taken by something else.
            return { added, skipped: entries.length - added, memories: await memories.importAll(userId, data.memories ?? [], data.statements ?? []) };
        },
        /**
         * Brings memories from another framework (see `fromMem0`). They are usable at once, tagged with where they came from,
         * and unconfirmed. With `dryRun`, only reports what would come in.
         */
        async importMemories(source, o) {
            return { ...(await memories.importForeign(user(o.filters), source.memories, o.from, !!o.dryRun)), truncated: source.truncated };
        },
        /** The memories of one import, as a group. */
        imported: async (o) => memories.imported(user(o.filters), o.from),
        /** Confirms every imported memory still in use. For the person, never a tool the model can call. */
        async confirmImported(o) {
            const userId = user(o.filters);
            const open = (await memories.imported(userId, o.from)).filter((m) => m.status === 'active' && m.strength !== 'established');
            for (const m of open)
                await memories.confirm(userId, m.id);
            return open.length;
        },
        /** Forgets every memory of one import. */
        async removeImported(o) {
            const userId = user(o.filters);
            const found = await memories.imported(userId, o.from);
            for (const m of found)
                await memories.forget(userId, m.id, !!o.erase);
            return found.length;
        },
        async capabilities() {
            return { record: true, actions: true, search: true, memories: true, approval: true, provenance: true, undo: true, questions: true };
        },
        close() {
            return store.close();
        },
    };
}
function asText(value) {
    if (value === undefined)
        return undefined;
    if (typeof value === 'string')
        return value;
    try {
        return JSON.stringify(value);
    }
    catch {
        return String(value);
    }
}
const writeCursor = (p) => encodeURIComponent(JSON.stringify([p.at, p.conversationId, p.seq]));
function readCursor(cursor) {
    try {
        const [at, conversationId, seq] = JSON.parse(decodeURIComponent(cursor));
        if (typeof at === 'string' && typeof conversationId === 'string' && Number.isInteger(seq))
            return { at, conversationId, seq };
    }
    catch {
        // falls through
    }
    throw new MemoryError('Invalid', 'not a cursor');
}

// What another memory framework implements (blueprint section 6), and the two ways of using one.
//
// Governed (`createMemory({ index })`): our records are the truth and the backend is one more way of searching them. It
// is given approved memory text only, and what it returns is filtered against our records before use.
//
// Direct (`directMemory(backend)`): their records are the truth. What needs our records is reported as not supported.
import { MemoryError } from './errors.js';
import { screenText } from './screen.js';
import { wrapNotes } from './context.js';
const unsupported = (name, what) => {
    throw new MemoryError('NotSupported', `${what} needs our own records: ${name} in direct mode does not have it`);
};
/** Their framework behind our method names. Secrets of known shapes are still removed before anything is sent. */
export function directMemory(backend, o = {}) {
    const screened = (input) => {
        if (typeof input === 'string')
            return screenText(input, o.redact);
        return input.filter((m) => !m.private).map((m) => ({ ...m, content: screenText(m.content, o.redact) })).filter((m) => m.content);
    };
    const userOf = (scope) => {
        if (typeof scope?.userId !== 'string' || scope.userId === '')
            throw new MemoryError('Invalid', 'userId is required');
        return scope;
    };
    const search = (query, options) => backend.search(query, userOf(options.filters), Math.min(Math.max(1, options.topK ?? 10), 100));
    return {
        async add(input, options) {
            const { infer, metadata, ...scope } = options;
            const said = screened(input);
            if (said.length === 0)
                return { results: [] };
            return { results: await backend.add(said, userOf(scope), { infer: infer ?? true, metadata }) };
        },
        async search(query, options) {
            return { results: await search(query, options) };
        },
        /** As with our own records, recall fails open: a backend that is down leaves the prompt without notes. */
        async buildContext(query, options) {
            let found = [];
            try {
                found = await search(query, options);
            }
            catch (error) {
                o.onError?.(error);
            }
            const memories = found.map((item) => ({ confirmed: false, memory: asMemory(item, options.filters) }));
            return wrapNotes({ memories, hits: [], replaced: new Map(), ask: [] }, options.budgetChars ?? 4000);
        },
        get: (id) => backend.get(id),
        async getAll(options) {
            return { results: await backend.getAll(userOf(options.filters)) };
        },
        async update(id, patch) {
            const text = screenText(patch.memory, o.redact);
            if (!text)
                throw new MemoryError('Invalid', 'nothing left to remember');
            await backend.update(id, text);
        },
        async delete(id, options = {}) {
            const { erased } = await backend.delete(id);
            if (options.erase && !erased)
                throw new MemoryError('NotSupported', `deleted, but ${backend.name} still holds the text`);
        },
        deleteAll: (options) => backend.deleteAll(userOf(options.filters)),
        async pending() {
            return unsupported(backend.name, 'approval');
        },
        async confirm() {
            return unsupported(backend.name, 'approval');
        },
        async reject() {
            return unsupported(backend.name, 'approval');
        },
        async why() {
            return unsupported(backend.name, 'provenance');
        },
        async undo() {
            return unsupported(backend.name, 'undo');
        },
        async capabilities() {
            return { record: false, actions: false, search: true, memories: true, approval: false, provenance: false, undo: false, questions: false };
        },
    };
}
function asMemory(item, scope) {
    const at = item.createdAt ?? new Date(0).toISOString();
    return {
        id: item.id, memory: item.memory, appliesWhen: [], status: 'active', strength: 'possible', lifetime: 'lasting',
        origin: 'user', how: 'said', scope, createdAt: at, updatedAt: item.updatedAt ?? at,
    };
}

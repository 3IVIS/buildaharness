function hashed(text) {
    let a = 0x811c9dc5;
    let b = 0x01000193;
    for (let i = 0; i < text.length; i++) {
        a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
        b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5);
    }
    return `${text.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}
const state = (id, data, a) => ({ collection: 'state', id, ...(a !== undefined && { a }), data });
const PENDING = 'index-pending';
export class Indexed {
    backend;
    store;
    onError;
    constructor(backend, store, onError) {
        this.backend = backend;
        this.store = store;
        this.onError = onError;
    }
    /**
     * Brings these memories, and any that failed before, up to date. A failure never fails the write to our records: it is
     * reported and tried again with the next change or `reindex`. Returns the ids whose text may still be in the backend:
     * a delete that failed, or one after which the backend still holds it.
     */
    async sync(userId, ids) {
        const waiting = (await this.store.docs(userId, 'state', { a: PENDING, limit: 1000 })).map((d) => d.data);
        const kept = [];
        for (const id of new Set([...waiting, ...ids])) {
            try {
                if (!(await this.one(userId, id)))
                    kept.push(id);
                await this.store.commit(userId, [], [{ collection: 'state', id: `ixp:${id}` }]);
            }
            catch (error) {
                this.onError?.(error);
                kept.push(id);
                await this.store.commit(userId, [state(`ixp:${id}`, id, PENDING)]);
            }
        }
        return kept;
    }
    async one(userId, id) {
        const memory = (await this.store.doc(userId, 'memory', id))?.data;
        const entry = (await this.store.doc(userId, 'state', `ix:${id}`))?.data;
        // Approved text only: what waits, is disputed, was replaced or gives orders never reaches the backend.
        const text = memory?.status === 'active' && !memory.instructionLike ? memory.memory : undefined;
        const hash = text === undefined ? undefined : hashed(text);
        if (entry?.hash === hash)
            return true;
        let erased = true;
        if (entry) {
            erased = (await this.backend.delete(entry.theirs)).erased;
            await this.store.commit(userId, [], [{ collection: 'state', id: `ix:${id}` }, { collection: 'state', id: `ixr:${entry.theirs}` }]);
        }
        if (text !== undefined) {
            const [added] = await this.backend.add(text, { userId }, { infer: false, metadata: { buildaharnessId: id } });
            if (!added)
                throw new Error(`${this.backend.name} stored nothing`);
            await this.store.commit(userId, [state(`ix:${id}`, { theirs: added.id, hash: hash }), state(`ixr:${added.id}`, id)]);
        }
        return erased;
    }
    /** Our ids of what the backend finds, best first. What it returns that we do not know is ignored. */
    async search(userId, query, limit) {
        if (!query.trim())
            return [];
        try {
            const found = await this.backend.search(query, { userId }, limit);
            const ours = await Promise.all(found.map(async (item) => (await this.store.doc(userId, 'state', `ixr:${item.id}`))?.data));
            return ours.filter((id) => id !== undefined);
        }
        catch (error) {
            this.onError?.(error);
            return [];
        }
    }
    removeAll(userId) {
        return this.backend.deleteAll({ userId });
    }
}

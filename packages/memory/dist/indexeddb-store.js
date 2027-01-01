// The browser store: the same port on IndexedDB, through Dexie. Nothing here needs Node.
//
// `erase` removes the rows; a browser decides when their bytes are overwritten.
import { Dexie } from 'dexie';
import { at, bm25, cosine, fits, searchable } from './entry.js';
import { words } from './text.js';
const CANDIDATES = 2000;
const VECTOR_SCAN = 20_000;
const LOW = Dexie.minKey;
const HIGH = Dexie.maxKey;
class Database extends Dexie {
    record;
    recordVector;
    conversation;
    doc;
    docVector;
    constructor(name) {
        super(name);
        this.version(1).stores({
            record: '++rid, &[userId+id], &[userId+conversationId+seq], [userId+at+conversationId+seq], [userId+rid], *userWords',
            recordVector: '[rid+model], rid',
            conversation: '[userId+conversationId], userId',
            doc: '++did, &[userId+collection+id], [userId+collection+a+id], [userId+collection+b+id], [userId+collection], userId, *userWords',
            docVector: 'did',
        });
    }
}
const underUser = (userId, list) => [...new Set(list)].map((w) => `${userId}\u0000${w}`);
function row(entry) {
    const list = words(searchable(entry));
    const { userId } = entry.scope;
    return { userId, id: entry.id, conversationId: entry.conversationId, seq: entry.seq, at: at(entry), hidden: false, words: list, userWords: underUser(userId, list), entry };
}
export class IndexedDbStore {
    db;
    constructor(name = 'buildaharness-agent-memory') {
        this.db = new Database(name);
    }
    write(task) {
        return this.db.transaction('rw', [this.db.record, this.db.recordVector, this.db.conversation, this.db.doc, this.db.docVector], task);
    }
    byId(userId, id) {
        return this.db.record.where('[userId+id]').equals([userId, id]).first();
    }
    async setLast(userId, conversationId, seq) {
        const known = await this.db.conversation.get([userId, conversationId]);
        await this.db.conversation.put({ userId, conversationId, lastSeq: Math.max(known?.lastSeq ?? 0, seq) });
    }
    async append(entries) {
        return this.write(async () => {
            const stored = [];
            for (const entry of entries) {
                const { userId } = entry.scope;
                if (await this.byId(userId, entry.id))
                    continue;
                const seq = ((await this.db.conversation.get([userId, entry.conversationId]))?.lastSeq ?? 0) + 1;
                const full = { ...entry, seq };
                await this.db.record.add(row(full));
                await this.setLast(userId, entry.conversationId, seq);
                stored.push(full);
            }
            return stored;
        });
    }
    async drop(userId, id) {
        const found = await this.byId(userId, id);
        if (!found)
            return;
        await this.db.recordVector.where('rid').equals(found.rid).delete();
        await this.db.record.delete(found.rid);
    }
    async restore(entries, options = {}) {
        return this.write(async () => {
            let added = 0;
            for (const entry of entries) {
                const { userId } = entry.scope;
                if (options.replace)
                    await this.drop(userId, entry.id);
                const taken = await this.db.record.where('[userId+conversationId+seq]').equals([userId, entry.conversationId, entry.seq]).count();
                if (taken || (await this.byId(userId, entry.id)))
                    continue;
                await this.db.record.add(row(entry));
                await this.setLast(userId, entry.conversationId, entry.seq);
                added++;
            }
            return added;
        });
    }
    async get(userId, id) {
        return (await this.byId(userId, id))?.entry;
    }
    async query(q) {
        const after = q.after;
        const rows = q.conversationId !== undefined
            ? this.db.record.where('[userId+conversationId+seq]').between([q.userId, q.conversationId, after?.seq ?? LOW], [q.userId, q.conversationId, HIGH], !after, true)
            : this.db.record
                .where('[userId+at+conversationId+seq]')
                .between(after ? [q.userId, after.at, after.conversationId, after.seq] : [q.userId, q.since ?? LOW], [q.userId, HIGH], !after, true);
        return (await rows.filter((r) => !r.hidden && fits(r.entry, q)).limit(q.limit).toArray()).map((r) => r.entry);
    }
    async matchWords(narrow, query, limit) {
        if (query.length === 0)
            return [];
        const wanted = new Set(query);
        const found = (await this.db.record.where('userWords').anyOf(underUser(narrow.userId, query)).distinct().filter((r) => !r.hidden && fits(r.entry, narrow)).toArray())
            .map((r) => ({ r, matched: [...wanted].filter((w) => r.words.includes(w)).length }))
            .sort((a, b) => b.matched - a.matched || b.r.rid - a.r.rid)
            .slice(0, CANDIDATES)
            .map(({ r }) => r);
        const scores = bm25(found.map((r) => r.words), query);
        return found.map((r, i) => ({ entry: r.entry, score: scores[i] })).sort((a, b) => b.score - a.score).slice(0, limit);
    }
    async putVectors(userId, model, vectors) {
        await this.write(async () => {
            for (const { id, vector } of vectors) {
                const found = await this.byId(userId, id);
                if (found)
                    await this.db.recordVector.put({ rid: found.rid, model, vector: Float32Array.from(vector) });
            }
        });
    }
    async nearest(narrow, model, vector, limit) {
        const rows = await this.db.record
            .where('[userId+rid]')
            .between([narrow.userId, LOW], [narrow.userId, HIGH])
            .reverse()
            .filter((r) => !r.hidden && fits(r.entry, narrow))
            .limit(VECTOR_SCAN)
            .toArray();
        const vectors = await this.db.recordVector.bulkGet(rows.map((r) => [r.rid, model]));
        return rows
            .flatMap((r, i) => (vectors[i] ? [{ entry: r.entry, score: cosine(vector, vectors[i].vector) }] : []))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);
    }
    async withoutVector(userId, model, limit) {
        const have = new Set((await this.db.recordVector.filter((v) => v.model === model).primaryKeys()).map(([rid]) => rid));
        const rows = await this.db.record.where('[userId+rid]').between([userId, LOW], [userId, HIGH]).filter((r) => !have.has(r.rid)).limit(limit).toArray();
        return rows.map((r) => r.entry);
    }
    docRow(userId, collection, id) {
        return this.db.doc.where('[userId+collection+id]').equals([userId, collection, id]).first();
    }
    async commit(userId, puts, removes = []) {
        await this.write(async () => {
            for (const { collection, id } of removes) {
                const found = await this.docRow(userId, collection, id);
                if (!found)
                    continue;
                await this.db.docVector.delete(found.did);
                await this.db.doc.delete(found.did);
            }
            for (const doc of puts) {
                const found = await this.docRow(userId, doc.collection, doc.id);
                // A vector belongs to the words it was made from.
                if (found && found.doc.text !== doc.text)
                    await this.db.docVector.delete(found.did);
                const list = doc.text ? words(doc.text) : [];
                await this.db.doc.put({
                    ...(found && { did: found.did }),
                    userId, collection: doc.collection, id: doc.id, a: doc.a ?? '', b: doc.b ?? '', words: list, userWords: underUser(userId, list), doc,
                });
            }
        });
    }
    async doc(userId, collection, id) {
        return (await this.docRow(userId, collection, id))?.doc;
    }
    async docs(userId, collection, o) {
        const [index, key] = o.a !== undefined ? ['[userId+collection+a+id]', [userId, collection, o.a]] : o.b !== undefined ? ['[userId+collection+b+id]', [userId, collection, o.b]] : ['[userId+collection+id]', [userId, collection]];
        const rows = await this.db.doc
            .where(index)
            .between([...key, o.after ?? LOW], [...key, HIGH], o.after === undefined, true)
            .filter((r) => o.b === undefined || r.doc.b === o.b)
            .limit(o.limit)
            .toArray();
        return rows.map((r) => r.doc);
    }
    inCollection(userId, collection) {
        return this.db.doc.where('[userId+collection]').equals([userId, collection]).toArray();
    }
    async matchDocs(userId, collection, query, limit) {
        if (query.length === 0)
            return [];
        const found = await this.db.doc.where('userWords').anyOf(underUser(userId, query)).distinct().filter((r) => r.collection === collection).toArray();
        const scores = bm25(found.map((r) => r.words), query);
        return found.map((r, i) => ({ doc: r.doc, score: scores[i] })).sort((a, b) => b.score - a.score).slice(0, limit);
    }
    async putDocVector(userId, collection, id, model, vector) {
        await this.write(async () => {
            const found = await this.docRow(userId, collection, id);
            if (found)
                await this.db.docVector.put({ did: found.did, model, vector: Float32Array.from(vector) });
        });
    }
    async nearestDocs(userId, collection, model, vector, limit) {
        const rows = await this.inCollection(userId, collection);
        const vectors = await this.db.docVector.bulkGet(rows.map((r) => r.did));
        return rows
            .flatMap((r, i) => (vectors[i]?.model === model ? [{ doc: r.doc, score: cosine(vector, vectors[i].vector) }] : []))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);
    }
    async hide(userId, ids, hidden) {
        await this.write(async () => {
            for (const id of ids) {
                const found = await this.byId(userId, id);
                if (found)
                    await this.db.record.update(found.rid, { hidden });
            }
        });
    }
    async removeEntries(userId, ids) {
        await this.write(async () => {
            for (const id of ids)
                await this.drop(userId, id);
        });
    }
    async remove(scope) {
        return this.write(async () => {
            const rows = await this.db.record
                .where('[userId+rid]')
                .between([scope.userId, LOW], [scope.userId, HIGH])
                .filter((r) => (scope.conversationId === undefined || r.conversationId === scope.conversationId) && (scope.agentId === undefined || r.entry.scope.agentId === scope.agentId))
                .toArray();
            const rids = rows.map((r) => r.rid);
            await this.db.recordVector.where('rid').anyOf(rids).delete();
            await this.db.record.bulkDelete(rids);
            if (scope.agentId === undefined) {
                await this.db.conversation.where('userId').equals(scope.userId).filter((c) => scope.conversationId === undefined || c.conversationId === scope.conversationId).delete();
            }
            if (scope.agentId === undefined && scope.conversationId === undefined) {
                const dids = (await this.db.doc.where('userId').equals(scope.userId).primaryKeys());
                await this.db.docVector.bulkDelete(dids);
                await this.db.doc.bulkDelete(dids);
            }
            return rows.length;
        });
    }
    async close() {
        this.db.close();
    }
}

import type { Doc, Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js';
import type { TimelineEntry } from './types.js';
export declare class InMemoryStore implements RecordStore {
    private entries;
    private readonly last;
    private readonly derived;
    private readonly docVectors;
    private readonly hidden;
    private vectors;
    private has;
    append(entries: readonly NewEntry[]): Promise<TimelineEntry[]>;
    restore(entries: readonly TimelineEntry[], options?: {
        replace?: boolean;
    }): Promise<number>;
    get(userId: string, id: string): Promise<TimelineEntry | undefined>;
    query(q: Query): Promise<TimelineEntry[]>;
    private visible;
    matchWords(narrow: Narrow, words: readonly string[], limit: number): Promise<Ranked[]>;
    putVectors(userId: string, model: string, vectors: readonly {
        id: string;
        vector: readonly number[];
    }[]): Promise<void>;
    nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]>;
    withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]>;
    remove(scope: RemoveScope): Promise<number>;
    private key;
    private collection;
    commit(userId: string, puts: readonly Doc[], removes?: readonly Pick<Doc, 'collection' | 'id'>[]): Promise<void>;
    doc(userId: string, collection: Doc['collection'], id: string): Promise<Doc | undefined>;
    docs(userId: string, collection: Doc['collection'], o: {
        a?: string;
        b?: string;
        after?: string;
        limit: number;
    }): Promise<Doc[]>;
    matchDocs(userId: string, collection: Doc['collection'], words: readonly string[], limit: number): Promise<{
        doc: Doc;
        score: number;
    }[]>;
    putDocVector(userId: string, collection: Doc['collection'], id: string, model: string, vector: readonly number[]): Promise<void>;
    nearestDocs(userId: string, collection: Doc['collection'], model: string, vector: readonly number[], limit: number): Promise<{
        doc: Doc;
        score: number;
    }[]>;
    hide(userId: string, ids: readonly string[], hidden: boolean): Promise<void>;
    removeEntries(userId: string, ids: readonly string[]): Promise<void>;
    close(): Promise<void>;
}

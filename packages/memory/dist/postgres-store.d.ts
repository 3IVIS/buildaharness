import type { Pool } from 'pg';
import type { Doc, Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js';
import type { TimelineEntry } from './types.js';
export declare class PostgresStore implements RecordStore {
    private readonly pool;
    private ready?;
    /** The pool is the host's: `close` ends it. */
    constructor(pool: Pool);
    private init;
    private transaction;
    private rows;
    private write;
    private insert;
    append(entries: readonly NewEntry[]): Promise<TimelineEntry[]>;
    restore(entries: readonly TimelineEntry[], options?: {
        replace?: boolean;
    }): Promise<number>;
    get(userId: string, id: string): Promise<TimelineEntry | undefined>;
    query(q: Query): Promise<TimelineEntry[]>;
    matchWords(narrow: Narrow, query: readonly string[], limit: number): Promise<Ranked[]>;
    putVectors(userId: string, model: string, vectors: readonly {
        id: string;
        vector: readonly number[];
    }[]): Promise<void>;
    nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]>;
    withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]>;
    commit(userId: string, puts: readonly Doc[], removes?: readonly Pick<Doc, 'collection' | 'id'>[]): Promise<void>;
    doc(userId: string, collection: Doc['collection'], id: string): Promise<Doc | undefined>;
    docs(userId: string, collection: Doc['collection'], o: {
        a?: string;
        b?: string;
        after?: string;
        limit: number;
    }): Promise<Doc[]>;
    matchDocs(userId: string, collection: Doc['collection'], query: readonly string[], limit: number): Promise<{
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
    remove(scope: RemoveScope): Promise<number>;
    close(): Promise<void>;
}

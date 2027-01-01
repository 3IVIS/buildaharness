import type { Doc, Narrow, NewEntry, Query, Ranked, RecordStore, RemoveScope } from './store.js';
import type { TimelineEntry } from './types.js';
/** Meaning search over the record compares with this many of the newest entries; older ones are found by their words. */
export declare const VECTOR_SCAN = 20000;
/** The layout of the file. A release that changes it raises this and upgrades older files. */
export declare const SCHEMA_VERSION = 1;
export declare class SqliteStore implements RecordStore {
    private readonly options;
    private readonly db;
    constructor(path: string, options?: {
        vectorScan?: number;
    });
    private write;
    private insert;
    private setLast;
    append(entries: readonly NewEntry[]): Promise<TimelineEntry[]>;
    private deleteEntry;
    restore(entries: readonly TimelineEntry[], options?: {
        replace?: boolean;
    }): Promise<number>;
    get(userId: string, id: string): Promise<TimelineEntry | undefined>;
    private narrowed;
    query(q: Query): Promise<TimelineEntry[]>;
    /** The query words worth ranking by: without the very common ones, unless nothing else is left. */
    private telling;
    matchWords(narrow: Narrow, query: readonly string[], limit: number): Promise<Ranked[]>;
    putVectors(userId: string, model: string, vectors: readonly {
        id: string;
        vector: readonly number[];
    }[]): Promise<void>;
    /** Exact comparison with the newest entries that fit, up to the scan limit. */
    nearest(narrow: Narrow, model: string, vector: readonly number[], limit: number): Promise<Ranked[]>;
    withoutVector(userId: string, model: string, limit: number): Promise<TimelineEntry[]>;
    remove(scope: RemoveScope, options?: {
        erase?: boolean;
    }): Promise<number>;
    /** The write-ahead log still holds the old pages until it is folded back and emptied. */
    private emptyLog;
    private dropDocs;
    commit(userId: string, puts: readonly Doc[], removes?: readonly Pick<Doc, 'collection' | 'id'>[]): Promise<void>;
    private toDoc;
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
    /** Exact comparison with every record of the collection; only the best are read in full. */
    nearestDocs(userId: string, collection: Doc['collection'], model: string, vector: readonly number[], limit: number): Promise<{
        doc: Doc;
        score: number;
    }[]>;
    hide(userId: string, ids: readonly string[], hidden: boolean): Promise<void>;
    removeEntries(userId: string, ids: readonly string[], options?: {
        erase?: boolean;
    }): Promise<void>;
    close(): Promise<void>;
}

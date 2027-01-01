import type { Backend } from './backend.js';
import type { RecordStore } from './store.js';
import type { Id } from './types.js';
export declare class Indexed {
    private readonly backend;
    private readonly store;
    private readonly onError?;
    constructor(backend: Backend, store: RecordStore, onError?: ((error: unknown) => void) | undefined);
    /**
     * Brings these memories, and any that failed before, up to date. A failure never fails the write to our records: it is
     * reported and tried again with the next change or `reindex`. Returns the ids whose text may still be in the backend:
     * a delete that failed, or one after which the backend still holds it.
     */
    sync(userId: string, ids: readonly Id[]): Promise<Id[]>;
    private one;
    /** Our ids of what the backend finds, best first. What it returns that we do not know is ignored. */
    search(userId: string, query: string, limit: number): Promise<Id[]>;
    removeAll(userId: string): Promise<void>;
}

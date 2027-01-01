import type { Mem0 } from './mem0.js';
import type { Iso } from './types.js';
export interface ForeignMemory {
    /** Their id, kept: importing again adds nothing twice. */
    id: string;
    memory: string;
    createdAt?: Iso;
    updatedAt?: Iso;
    metadata?: Record<string, unknown>;
}
export interface ImportReport {
    /** What came in (or, on a dry run, would): all of it unconfirmed until the person says otherwise. */
    added: {
        id: string;
        memory: string;
    }[];
    /** Already here. */
    skipped: number;
    /** Screened out, or something the person asked to have forgotten. */
    blocked: number;
    /** The source may hold more than it gave. */
    truncated: boolean;
}
/** Everything mem0's open-source library holds for one user. */
export declare function fromMem0(mem0: Pick<Mem0, 'getAll'>, userId: string): Promise<{
    memories: ForeignMemory[];
    truncated: boolean;
}>;
/** The hosted mem0 client, which has pages. Written to its published types; not run against the service. */
export declare function fromMem0Platform(client: {
    getAll(o: Record<string, unknown>): Promise<{
        results: {
            id: string;
            memory?: string;
            createdAt?: unknown;
            updatedAt?: unknown;
            metadata?: unknown;
        }[];
    }>;
}, userId: string, pageSize?: number): Promise<{
    memories: ForeignMemory[];
    truncated: boolean;
}>;

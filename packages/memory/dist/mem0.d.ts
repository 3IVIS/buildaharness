import type { Backend } from './backend.js';
interface Mem0Item {
    id: string;
    memory: string;
    score?: number;
    createdAt?: string;
    updatedAt?: string;
    metadata?: Record<string, unknown>;
}
/** The parts of `Memory` from `mem0ai/oss` that are used. */
export interface Mem0 {
    add(input: string | {
        role: string;
        content: string;
    }[], o: Record<string, unknown>): Promise<{
        results: Mem0Item[];
    }>;
    search(query: string, o: Record<string, unknown>): Promise<{
        results: Mem0Item[];
    }>;
    get(id: string): Promise<Mem0Item | null>;
    getAll(o: Record<string, unknown>): Promise<{
        results: Mem0Item[];
    }>;
    update(id: string, data: {
        text: string;
    }): Promise<unknown>;
    delete(id: string): Promise<unknown>;
    deleteAll(o: Record<string, unknown>): Promise<unknown>;
    history(id: string): Promise<unknown[]>;
}
/** mem0 returns 20 unless asked for more, and has no pages: a user with more than this is cut off. */
export declare const MEM0_MOST = 10000;
/** mem0 refuses ids with whitespace. */
export declare const mem0Id: (id: string) => string;
/**
 * Make the instance with `disableHistory: true` if erasing must leave no text: mem0's history keeps what was deleted,
 * and `delete` then reports `erased: false`.
 */
export declare function mem0Backend(mem0: Mem0): Backend;
export {};
